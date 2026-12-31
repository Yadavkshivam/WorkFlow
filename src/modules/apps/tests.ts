import 'server-only';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '@/lib/db';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { InputError, NotFoundError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { validateInputs } from './fields';
import { parseInputSchema, resultFromRun } from './graph';
import { publishApp, startAppRunAs, type PublishSettings } from './service';
import { checkAll, expectationSchema, type Expectation } from './test-checks';
import { asRecord } from '@/lib/execution/node-data';
import { asJson } from '@/lib/json';
import { cut } from '@/lib/text';

// Test cases ("evals") for a published app: saved inputs plus checks on the
// result. Test runs approve human reviews automatically and skip side effects
// (saved records, non-GET HTTP calls). They run after every publish.

// Saved inputs per test case, measured as JSON (files are stored as data URLs).
export const MAX_TEST_INPUT_CHARS = 12_000_000;

export const testCaseSchema = z.object({
  name: z.string().trim().min(1, 'Name the test case.').max(80),
  inputs: z.record(z.string(), z.unknown()),
  expectations: z.array(expectationSchema).max(20).default([]),
});

export async function createTestCase(ctx: { workspaceId: string; userId: string }, appId: string, input: z.input<typeof testCaseSchema>) {
  const parsed = testCaseSchema.parse(input);
  const app = await db.workflowApp.findFirst({
    where: { id: appId, workspaceId: ctx.workspaceId },
    select: { id: true, currentVersion: { select: { inputSchema: true } } },
  });
  if (!app?.currentVersion) throw new NotFoundError('App not found.');
  const validation = validateInputs(parseInputSchema(app.currentVersion.inputSchema), parsed.inputs);
  if (!validation.ok) return { ok: false as const, fieldErrors: validation.fieldErrors };
  // A 4 MB file (the form's limit) is about 5.4 MB as a data URL; allow a couple of those.
  if (JSON.stringify(validation.values).length > MAX_TEST_INPUT_CHARS) throw new InputError('Test inputs must be under 12 MB in total; use smaller files.');
  if ((await db.appTestCase.count({ where: { appId } })) >= 50) throw new InputError('An app can have at most 50 test cases.');

  const created = await db.appTestCase.create({
    data: {
      workspaceId: ctx.workspaceId,
      appId,
      name: parsed.name,
      inputs: asJson(validation.values),
      expectations: asJson(parsed.expectations),
      createdById: ctx.userId,
    },
    select: { id: true },
  });
  return { ok: true as const, id: created.id };
}

export async function deleteTestCase(workspaceId: string, appId: string, testCaseId: string) {
  const { count } = await db.appTestCase.deleteMany({ where: { id: testCaseId, appId, workspaceId } });
  if (count === 0) throw new NotFoundError('Test case not found.');
}

export async function runTestCases(ctx: { workspaceId: string; userId: string }, appId: string) {
  const cases = await db.appTestCase.findMany({ where: { appId, workspaceId: ctx.workspaceId }, select: { id: true, inputs: true } });
  let started = 0;
  for (const testCase of cases) {
    const outcome = await startAppRunAs({
      workspaceId: ctx.workspaceId,
      actorId: ctx.userId,
      appId,
      submitted: testCase.inputs,
      source: 'test',
      testCaseId: testCase.id,
    });
    await db.appTestCase.update({
      where: { id: testCase.id },
      data: outcome.ok
        ? { lastRunId: outcome.runId, lastStatus: 'running', lastDetails: Prisma.DbNull, lastRunAt: new Date() }
        : {
            lastRunId: null,
            lastStatus: 'failed',
            lastRunAt: new Date(),
            lastDetails: { error: 'The saved inputs no longer fit the published form.', fieldErrors: outcome.fieldErrors },
          },
    });
    if (outcome.ok) started += 1;
  }
  return { started, total: cases.length };
}

/** Publishes the saved workflow, then runs the app's test cases against the new version. */
export async function publishAndTest(ctx: WorkspaceContext, workflowId: string, settings: PublishSettings, options?: { sameName?: boolean }) {
  const outcome = await publishApp(ctx, workflowId, settings, options);
  if (outcome.ok) {
    // The new version is live already; a problem starting tests must not report the publish as failed.
    try {
      const app = await db.workflowApp.findUnique({ where: { workflowId }, select: { id: true } });
      if (app) await runTestCases({ workspaceId: ctx.workspace.id, userId: ctx.userId }, app.id);
    } catch (error) {
      logger.error('Starting test cases after publish failed', error);
    }
  }
  return outcome;
}

// Lists test cases, grading any whose run has finished since the last look.
export async function listTestCases(workspaceId: string, appId: string) {
  const cases = await db.appTestCase.findMany({ where: { appId, workspaceId }, orderBy: { createdAt: 'asc' } });
  const running = cases.filter((testCase) => testCase.lastStatus === 'running' && testCase.lastRunId);
  if (running.length > 0) {
    const runs = await db.workflowRun.findMany({
      where: { id: { in: running.map((testCase) => testCase.lastRunId!) }, workspaceId },
      select: { id: true, status: true, definition: true, outputs: true, nodeDetails: true },
    });
    const byId = new Map(runs.map((run) => [run.id, run]));
    for (const testCase of running) {
      const run = byId.get(testCase.lastRunId!);
      if (!run || run.status === 'running') continue;
      let lastStatus: string;
      let lastDetails: Record<string, unknown>;
      if (run.status === 'success') {
        const result = resultFromRun(run.definition, run.outputs);
        const graded = checkAll(result, (testCase.expectations ?? []) as Expectation[]);
        lastStatus = graded.passed ? 'passed' : 'failed';
        lastDetails = { checks: graded.checks, result: cut(JSON.stringify(result ?? null), 2_000) };
      } else {
        const failed = (Array.isArray(run.nodeDetails) ? run.nodeDetails.map(asRecord) : []).find((detail) => detail.error);
        lastStatus = 'failed';
        lastDetails = { error: failed?.error ?? `The run ended with status "${run.status}".` };
      }
      await db.appTestCase.update({ where: { id: testCase.id }, data: { lastStatus, lastDetails: asJson(lastDetails) } });
      testCase.lastStatus = lastStatus;
      testCase.lastDetails = lastDetails as Prisma.JsonValue;
    }
  }
  return cases.map((testCase) => ({
    id: testCase.id,
    name: testCase.name,
    inputs: testCase.inputs as Record<string, unknown>,
    expectations: (testCase.expectations ?? []) as Expectation[],
    lastStatus: testCase.lastStatus,
    lastDetails: (testCase.lastDetails ?? null) as Record<string, unknown> | null,
    lastRunAt: testCase.lastRunAt?.toISOString() ?? null,
  }));
}
