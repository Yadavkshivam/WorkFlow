import 'server-only';
import { Prisma } from '@prisma/client';
import type { Edge, Node } from '@xyflow/react';
import { z } from 'zod';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { ChangedElsewhereError, ConflictError, NotFoundError } from '@/lib/errors';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { dispatchWorkflowRun } from '@/lib/execution/runner';
import { canonicalNodeType } from '@/lib/execution/engine';
import { APP_ICONS, APP_LAYOUT_VALUES, slugify, STEP_NAMES } from './constants';
import { breakingInputChanges, inputsForHistory, validateInputs, type PublishedField } from './fields';
import { checkWorkflowForPublish, injectInputs, parseInputSchema, resultFromRun } from './graph';
import { asRecord } from '@/lib/execution/node-data';
import { asJson } from '@/lib/json';
import { explanationOf } from './explanation';

export const publishSettingsSchema = z.object({
  name: z.string().trim().min(1, 'Give the app a name.').max(60, 'Keep the name under 60 characters.'),
  description: z.string().trim().max(280, 'Keep the description under 280 characters.').optional().default(''),
  icon: z.enum(APP_ICONS).default('sparkles'),
  layout: z.enum(APP_LAYOUT_VALUES).default('form_result'),
  acknowledgeBreaking: z.boolean().optional().default(false),
});

export type PublishOptions = { sameName?: boolean; revision?: string };
export type PublishSettings = z.input<typeof publishSettingsSchema>;

export type PublishOutcome =
  | { ok: true; slug: string; version: number }
  | { ok: false; errors: string[] }
  | { ok: false; breaking: string[] };

export async function getPublishState(workspaceId: string, workflowId: string) {
  const workflow = await db.workflow.findFirst({
    where: { id: workflowId, workspaceId },
    select: {
      id: true,
      name: true,
      explanation: true,
      app: {
        select: {
          id: true,
          slug: true,
          name: true,
          description: true,
          icon: true,
          layout: true,
          isActive: true,
          currentVersion: { select: { version: true, createdAt: true } },
        },
      },
    },
  });
  if (!workflow) throw new NotFoundError('Workflow not found.');
  return { workflowName: workflow.name, explanation: explanationOf(workflow.explanation)?.text ?? '', app: workflow.app };
}

async function uniqueSlug(tx: Prisma.TransactionClient, workspaceId: string, name: string) {
  const base = slugify(name) || 'app';
  const taken = new Set(
    (
      await tx.workflowApp.findMany({
        where: { workspaceId, slug: { startsWith: base } },
        select: { slug: true },
      })
    ).map((app) => app.slug)
  );
  if (!taken.has(base)) return base;
  for (let n = 2; n < 1000; n += 1) {
    if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  }
  return `${base}-${crypto.randomUUID().slice(0, 6)}`;
}

// Two publishes of one workflow at the same moment both compute the next
// version number (or both create the app); the unique index stops the second.
async function publishTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
  try {
    return await db.$transaction(work);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictError('Someone published this app at the same moment. Reload and publish again.');
    }
    throw error;
  }
}

/**
 * Freezes the saved workflow as a new version and shows it in the sidebar.
 *
 * The workflow takes the app's name the first time, and later while both have
 * the same one, so a tool is not called two things. A workflow renamed on
 * purpose keeps its name; `sameName` (the Create screen, where people see only
 * one name) gives both the same.
 *
 * `revision` is the version the person has seen. It is compared on the very row
 * that is copied, so nobody publishes somebody else's unfinished change.
 */
export async function publishApp(ctx: WorkspaceContext, workflowId: string, input: PublishSettings, { sameName = false, revision }: PublishOptions = {}): Promise<PublishOutcome> {
  const parsed = publishSettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((issue) => issue.message) };
  const settings = parsed.data;

  const workflow = await db.workflow.findFirst({
    where: { id: workflowId, workspaceId: ctx.workspace.id },
    select: { id: true, name: true, nodes: true, edges: true, explanation: true, revision: true },
  });
  if (!workflow) throw new NotFoundError('Workflow not found.');
  if (revision !== undefined && revision !== workflow.revision) throw new ChangedElsewhereError();

  const check = checkWorkflowForPublish(workflow.nodes, workflow.edges);
  if (check.errors.length > 0) return { ok: false, errors: check.errors };

  const existing = await db.workflowApp.findUnique({
    where: { workflowId },
    select: { id: true, name: true, currentVersion: { select: { inputSchema: true } } },
  });
  if (existing?.currentVersion && !settings.acknowledgeBreaking) {
    const breaking = breakingInputChanges(parseInputSchema(existing.currentVersion.inputSchema), check.fields);
    if (breaking.length > 0) return { ok: false, breaking };
  }

  const result = await publishTransaction(async (tx) => {
    let app = existing
      ? await tx.workflowApp.update({
          where: { id: existing.id },
          data: {
            name: settings.name,
            description: settings.description || null,
            icon: settings.icon,
            layout: settings.layout,
            isActive: true,
          },
        })
      : null;

    if (!app) {
      const order = await tx.workflowApp.count({ where: { workspaceId: ctx.workspace.id } });
      app = await tx.workflowApp.create({
        data: {
          workspaceId: ctx.workspace.id,
          workflowId,
          slug: await uniqueSlug(tx, ctx.workspace.id, settings.name),
          name: settings.name,
          description: settings.description || null,
          icon: settings.icon,
          layout: settings.layout,
          sidebarOrder: order,
          createdById: ctx.userId,
        },
      });
    }

    if (workflow.name !== settings.name && (sameName || !existing || existing.name === workflow.name)) {
      await tx.workflow.update({ where: { id: workflowId }, data: { name: settings.name } });
    }

    const explanation = explanationOf(workflow.explanation);
    if (explanation && !explanation.published) await tx.workflow.update({ where: { id: workflowId }, data: { explanation: asJson({ ...explanation, published: true }) } });

    const last = await tx.workflowAppVersion.findFirst({
      where: { appId: app.id },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const version = await tx.workflowAppVersion.create({
      data: {
        workspaceId: ctx.workspace.id,
        appId: app.id,
        version: (last?.version ?? 0) + 1,
        nodes: asJson(check.nodes),
        edges: asJson(check.edges),
        inputSchema: asJson(check.fields),
        publishedById: ctx.userId,
      },
    });
    await tx.workflowApp.update({ where: { id: app.id }, data: { currentVersionId: version.id } });

    await recordAudit(
      {
        workspaceId: ctx.workspace.id,
        actorId: ctx.userId,
        action: 'app.published',
        targetType: 'workflow_app',
        targetId: app.id,
        meta: { workflowId, version: version.version },
      },
      tx
    );
    return { slug: app.slug, version: version.version };
  });

  return { ok: true, ...result };
}

export async function unpublishApp(ctx: WorkspaceContext, workflowId: string) {
  const app = await db.workflowApp.findFirst({
    where: { workflowId, workspaceId: ctx.workspace.id },
    select: { id: true },
  });
  if (!app) throw new NotFoundError('This workflow is not published.');

  await db.$transaction(async (tx) => {
    await tx.workflowApp.update({ where: { id: app.id }, data: { isActive: false } });
    await recordAudit(
      { workspaceId: ctx.workspace.id, actorId: ctx.userId, action: 'app.unpublished', targetType: 'workflow_app', targetId: app.id },
      tx
    );
  });
}

export async function listSidebarApps(workspaceId: string) {
  return db.workflowApp.findMany({
    where: { workspaceId, isActive: true, currentVersionId: { not: null } },
    orderBy: [{ sidebarOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, slug: true, name: true, icon: true, description: true, workflowId: true },
  });
}

// The apps a key may run, with their form fields: the ones with API access
// turned on or, for a person's Chrome connection, everything published. Used
// by the Chrome extension and other API clients to build the form.
export async function listApiApps(workspaceId: string, { forPerson = false } = {}) {
  const apps = await db.workflowApp.findMany({
    where: { workspaceId, isActive: true, ...(forPerson ? {} : { apiEnabled: true }), currentVersionId: { not: null } },
    orderBy: [{ sidebarOrder: 'asc' }, { createdAt: 'asc' }],
    select: { slug: true, name: true, description: true, icon: true, workflowId: true, currentVersion: { select: { version: true, inputSchema: true } } },
  });
  return apps.map((app) => ({
    slug: app.slug,
    ...(forPerson ? { workflowId: app.workflowId } : {}), // to improve it
    name: app.name,
    description: app.description ?? '',
    icon: app.icon,
    version: app.currentVersion?.version ?? null,
    fields: parseInputSchema(app.currentVersion?.inputSchema),
  }));
}

export async function getAppBySlug(workspaceId: string, slug: string) {
  const app = await db.workflowApp.findFirst({
    where: { workspaceId, slug, isActive: true },
    select: {
      id: true,
      slug: true,
      name: true,
      description: true,
      icon: true,
      layout: true,
      workflowId: true,
      currentVersion: { select: { id: true, version: true, inputSchema: true, createdAt: true } },
    },
  });
  if (!app?.currentVersion) return null;
  return { ...app, version: app.currentVersion.version, fields: parseInputSchema(app.currentVersion.inputSchema) };
}

export type AppRunSummary = {
  id: string;
  status: string;
  startedAt: string;
  duration: number | null;
  version: number | null;
  source: string;
};

export async function listAppRuns(workspaceId: string, appId: string, take = 25): Promise<AppRunSummary[]> {
  const runs = await db.workflowRun.findMany({
    where: { workspaceId, appVersion: { appId }, source: { not: 'test' } },
    orderBy: { startedAt: 'desc' },
    take,
    select: { id: true, status: true, startedAt: true, duration: true, source: true, appVersion: { select: { version: true } } },
  });
  return runs.map((run) => ({
    source: run.source,
    id: run.id,
    status: run.status,
    startedAt: run.startedAt.toISOString(),
    duration: run.duration,
    version: run.appVersion?.version ?? null,
  }));
}

export type StartRunOutcome = { ok: true; runId: string } | { ok: false; fieldErrors: Record<string, string> };

export type RunSource = 'app' | 'api' | 'chrome' | 'schedule' | 'mcp' | 'test';

// Validates the form against the current version and runs that frozen version.
export async function startAppRun(ctx: WorkspaceContext, appId: string, submitted: unknown): Promise<StartRunOutcome> {
  return startAppRunAs({ workspaceId: ctx.workspace.id, actorId: ctx.userId, appId, submitted, source: 'app' });
}

// Shared by every way an app can start: the form, the API/webhook, the
// schedule, MCP and test cases. `require` limits it to apps that opted in.
export async function startAppRunAs(input: {
  workspaceId: string;
  actorId: string;
  appId: string;
  submitted: unknown;
  source: RunSource;
  testCaseId?: string;
  require?: 'apiEnabled' | 'mcpEnabled';
  /** The id for the run. When it exists already, this is a repeat of the request that started it. */
  runId?: string;
}): Promise<StartRunOutcome> {
  if (input.runId && (await db.workflowRun.count({ where: { id: input.runId, workspaceId: input.workspaceId } })) > 0) {
    return { ok: true, runId: input.runId };
  }
  const app = await db.workflowApp.findFirst({
    where: { id: input.appId, workspaceId: input.workspaceId, isActive: true, ...(input.require ? { [input.require]: true } : {}) },
    select: {
      id: true,
      workflowId: true,
      currentVersion: { select: { id: true, nodes: true, edges: true, inputSchema: true } },
    },
  });
  if (!app?.currentVersion) throw new NotFoundError('This app is not published.');

  const fields: PublishedField[] = parseInputSchema(app.currentVersion.inputSchema);
  const validation = validateInputs(fields, input.submitted);
  if (!validation.ok) return { ok: false, fieldErrors: validation.fieldErrors };

  const nodes = injectInputs(app.currentVersion.nodes as unknown as Node[], validation.values);
  const edges = app.currentVersion.edges as unknown as Edge[];

  const run = await db.workflowRun.create({
    data: {
      id: input.runId,
      workspaceId: input.workspaceId,
      workflowId: app.workflowId,
      userId: input.actorId,
      source: input.source,
      testCaseId: input.testCaseId ?? null,
      scope: 'full',
      status: 'running',
      nodeDetails: [],
      definition: asJson({ nodes, edges }),
      appVersionId: app.currentVersion.id,
      inputs: asJson(inputsForHistory(fields, validation.values)),
    },
    select: { id: true },
  });

  try {
    await dispatchWorkflowRun({
      runId: run.id,
      workspaceId: input.workspaceId,
      workflowId: app.workflowId,
      nodes,
      edges,
      scope: 'full',
      targetNodeIds: [],
      immediate: input.source === 'mcp',
    });
  } catch (error) {
    await db.workflowRun.updateMany({
      where: { id: run.id, workspaceId: input.workspaceId },
      data: {
        status: 'failed',
        completedAt: new Date(),
        nodeDetails: [{ id: 'workflow', name: 'Workflow', status: 'failed', error: 'The run could not be started.' }],
      },
    });
    throw error;
  }

  return { ok: true, runId: run.id };
}

export type AppRunDetail = {
  id: string;
  status: string;
  startedAt: string;
  completedAt: string | null;
  duration: number | null;
  version: number | null;
  inputs: Record<string, unknown>;
  result: unknown;
  error: string | null;
  source: string;
  reviews: { id: string; title: string; instructions: string | null; value: unknown }[];
  steps: { id: string; name: string; status: string; duration?: number; error?: string }[];
};

// exposedVia limits API-key callers to runs of apps that opted in to that channel.
export async function getAppRun(
  workspaceId: string,
  runId: string,
  options: { exposedVia?: 'apiEnabled' | 'mcpEnabled'; practice?: boolean } = {}
): Promise<AppRunDetail | null> {
  const run = await db.workflowRun.findFirst({
    where: {
      id: runId,
      workspaceId,
      // Practice runs belong to a workflow that may not be published yet.
      ...(options.practice ? { appVersionId: null, source: 'test' } : { appVersionId: { not: null } }),
      ...(options.exposedVia ? { appVersion: { app: { [options.exposedVia]: true } } } : {}),
    },
    select: {
      id: true,
      status: true,
      startedAt: true,
      completedAt: true,
      duration: true,
      inputs: true,
      outputs: true,
      definition: true,
      nodeDetails: true,
      source: true,
      appVersion: { select: { version: true } },
      reviews: { where: { status: 'PENDING' }, select: { id: true, title: true, instructions: true, value: true } },
    },
  });
  if (!run) return null;

  const details = Array.isArray(run.nodeDetails) ? run.nodeDetails.map(asRecord) : [];
  const steps = details.map((detail) => ({
    id: String(detail?.id ?? ''),
    name: STEP_NAMES[canonicalNodeType(typeof detail.type === 'string' ? detail.type : undefined)] ?? String(detail.name ?? 'Step'),
    status: String(detail?.status ?? 'running'),
    ...(typeof detail?.duration === 'number' ? { duration: detail.duration } : {}),
    ...(detail?.error ? { error: String(detail.error) } : {}),
  }));

  return {
    id: run.id,
    status: run.status,
    startedAt: run.startedAt.toISOString(),
    completedAt: run.completedAt?.toISOString() ?? null,
    duration: run.duration,
    version: run.appVersion?.version ?? null,
    inputs: (run.inputs ?? {}) as Record<string, unknown>,
    result: run.status === 'success' ? resultFromRun(run.definition, run.outputs) : null,
    error: steps.find((step) => step.error)?.error ?? null,
    source: run.source,
    reviews: run.reviews,
    steps,
  };
}
