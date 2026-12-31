import 'server-only';
import { Prisma } from '@prisma/client';
import type { Edge, Node } from '@xyflow/react';
import { z } from 'zod';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { hasRole } from '@/lib/auth/roles';
import { recordAudit } from '@/lib/audit';
import { db } from '@/lib/db';
import { ConflictError, InputError, NotFoundError } from '@/lib/errors';
import { asJson } from '@/lib/json';
import { asRecord } from '@/lib/execution/node-data';
import { logger } from '@/lib/logger';
import { buildExecutionPlan, canonicalNodeType } from '@/lib/execution/engine';
import { dispatchOrMarkFailed } from '@/lib/execution/runner';
import { DEFAULT_INPUTS_ID, DEFAULT_RESPONSE_ID } from './assistant-spec';
import { STEP_EXPLANATIONS } from './constants';
import { designWorkflow } from './designer';
import { inputsForHistory, validateInputs, type PublishedField } from './fields';
import { checkWorkflowForPublish, injectInputs } from './graph';
import { getAppRun, type PublishSettings } from './service';
import { CHANGED_ELSEWHERE, nextRevision } from '@/modules/workflows/graph';
import { descriptionFrom, explanationOf, newExplanation } from './explanation';
import { publishAndTest } from './tests';
import { getTriggerSettings, updateTriggerSettings } from './triggers';
import { cut } from '@/lib/text';

// The guided "Create" screen: describe a problem, try the result, say what is
// wrong, publish. It works on ordinary workflows, so anything made here can
// also be opened on the canvas, and the other way round.

export type BuilderStep = { id: string; label: string; does: string };

export type BuilderView = {
  workflowId: string;
  name: string;
  summary: string; // what the AI said it does
  steps: BuilderStep[];
  fields: PublishedField[];
  problems: string[]; // what still stops it from being published
  published: { slug: string; name: string; apiEnabled: boolean } | null;
  canUndo: boolean; // undoLastChange would work
  // Which version of the steps this is; Undo and Publish on the website name it,
  // so they never act on one the person has not seen. The steps themselves stay
  // on the server: they can hold keys of other services.
  revision: string;
};

/** The Chrome extension gets the summary next to the view, and keeps no revision. */
export function viewForExtension({ revision: _revision, summary: _summary, ...view }: BuilderView) {
  return view;
}

export const buildSchema = z.object({
  workflowId: z.string().min(1).optional(),
  request: z.string().trim().min(3).max(4_000),
  history: z.array(z.string().max(4_000)).max(10).default([]),
  lastRunId: z.string().min(1).optional(),
});

const startingGraph = () => ({
  nodes: [
    { id: DEFAULT_INPUTS_ID, type: 'requestInputs', position: { x: 80, y: 260 }, deletable: false, data: { fields: [] } },
    { id: DEFAULT_RESPONSE_ID, type: 'responseNode', position: { x: 920, y: 260 }, deletable: false, data: {} },
  ] as Node[],
  edges: [] as Edge[],
});

function describeSteps(nodes: Node[], edges: Edge[]): BuilderStep[] {
  let order: string[];
  try {
    order = buildExecutionPlan(nodes, edges).waves.flat();
  } catch {
    order = nodes.map((node) => node.id);
  }
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return order.flatMap((id) => {
    const node = byId.get(id);
    const type = canonicalNodeType(node?.type);
    if (!node || type === 'requestInputs' || type === 'responseNode') return [];
    const does = STEP_EXPLANATIONS[type] ?? 'Runs a step';
    return [{ id, label: String(node.data?.label || does), does }];
  });
}

async function loadWorkflow(workspaceId: string, workflowId: string) {
  const workflow = await db.workflow.findFirst({
    where: { id: workflowId, workspaceId },
    select: { id: true, name: true, nodes: true, edges: true, undo: true, lastChange: true, explanation: true, revision: true, updatedAt: true, app: { select: { slug: true, name: true, description: true, isActive: true, apiEnabled: true } } },
  });
  if (!workflow) throw new NotFoundError('Workflow not found.');
  return workflow;
}

export async function getBuilderView(workspaceId: string, workflowId: string): Promise<BuilderView> {
  const workflow = await loadWorkflow(workspaceId, workflowId);
  const check = checkWorkflowForPublish(workflow.nodes, workflow.edges);
  return {
    workflowId: workflow.id,
    name: workflow.name,
    summary: explanationOf(workflow.explanation)?.text || workflow.app?.description || '',
    steps: describeSteps(check.nodes, check.edges),
    fields: check.fields,
    problems: check.errors,
    published: workflow.app?.isActive ? { slug: workflow.app.slug, name: workflow.app.name, apiEnabled: workflow.app.apiEnabled } : null,
    canUndo: workflow.undo !== null,
    revision: workflow.revision,
  };
}

async function lastRunFor(workspaceId: string, workflowId: string, runId: string) {
  const owned = await db.workflowRun.count({ where: { id: runId, workspaceId, workflowId } });
  const run = owned ? await getAppRun(workspaceId, runId, { practice: true }) : null;
  if (!run) return undefined;
  // Files are already replaced by a marker in the saved inputs.
  return cut(JSON.stringify({ inputs: run.inputs, result: run.result, error: run.error }), 6_000);
}

/** The summary saved with this very request, or null when it was not saved yet. */
function savedBefore(lastChange: unknown, requestId?: string) {
  const { id, summary } = asRecord(lastChange);
  return requestId && id === requestId ? String(summary ?? '') : null;
}

const remember = (id: string | undefined, summary: string) => (id ? { lastChange: { id, summary } } : {});

/**
 * Builds a new workflow, or changes the one given, and saves it. `requestId`
 * stays the same when a request is repeated: it is the id of a new workflow,
 * and is kept with a change, so neither is made twice.
 */
export async function buildFromRequest(ctx: WorkspaceContext, input: z.output<typeof buildSchema>, requestId?: string) {
  const workspaceId = ctx.workspace.id;

  if (!input.workflowId) {
    const made = requestId ? await db.workflow.findFirst({ where: { id: requestId, workspaceId }, select: { id: true, lastChange: true } }) : null;
    if (made) return { summary: savedBefore(made.lastChange, requestId) ?? '', view: await getBuilderView(workspaceId, made.id) };
    // Created only once the design worked, so a failed attempt leaves nothing behind.
    const design = await designWorkflow(ctx, { name: '', request: input.request, mode: 'create', ...startingGraph(), guided: true });
    const workflow = await db.$transaction(async (tx) => {
      const created = await tx.workflow.create({
        data: { id: requestId, workspaceId, userId: ctx.userId, name: design.name, nodes: asJson(design.nodes), edges: asJson(design.edges), explanation: newExplanation(design.summary), ...remember(requestId, design.summary) },
        select: { id: true },
      });
      await recordAudit({ workspaceId, actorId: ctx.userId, action: 'workflow.created_from_description', targetType: 'workflow', targetId: created.id }, tx);
      return created;
    });
    return { summary: design.summary, view: await getBuilderView(workspaceId, workflow.id) };
  }

  const workflow = await loadWorkflow(workspaceId, input.workflowId);
  const before = savedBefore(workflow.lastChange, requestId);
  if (before !== null) return { summary: before, view: await getBuilderView(workspaceId, workflow.id) };
  const design = await designWorkflow(ctx, {
    name: workflow.name,
    request: input.request,
    mode: 'modify',
    nodes: workflow.nodes as unknown as Node[],
    edges: workflow.edges as unknown as Edge[],
    history: input.history,
    guided: true,
    lastRun: input.lastRunId ? await lastRunFor(workspaceId, workflow.id, input.lastRunId) : undefined,
  });
  // Someone may have edited it on the canvas while the AI was working.
  const { count } = await db.workflow.updateMany({
    where: { id: workflow.id, workspaceId, updatedAt: workflow.updatedAt },
    data: { nodes: asJson(design.nodes), edges: asJson(design.edges), undo: asJson({ nodes: workflow.nodes, edges: workflow.edges }), explanation: newExplanation(design.summary, workflow.explanation), ...nextRevision(), ...remember(requestId, design.summary) },
  });
  if (count === 0) throw new ConflictError(CHANGED_ELSEWHERE);
  return { summary: design.summary, view: await getBuilderView(workspaceId, workflow.id) };
}

/**
 * Takes back the last change by the AI, from the version kept with the
 * workflow. `seen` is the revision the person is looking at: when it is another
 * one by now, the last change is not the one they mean.
 */
export async function undoLastChange(ctx: WorkspaceContext, workflowId: string, { requestId, seen }: { requestId?: string; seen?: string } = {}) {
  const { undo, lastChange, explanation, revision, updatedAt } = await loadWorkflow(ctx.workspace.id, workflowId);
  if (savedBefore(lastChange, requestId) !== null) return getBuilderView(ctx.workspace.id, workflowId);
  if (seen !== undefined && seen !== revision) throw new ConflictError(CHANGED_ELSEWHERE);
  if (!undo) throw new ConflictError('There is nothing to undo any more.');
  const { nodes, edges } = undo as { nodes: Prisma.InputJsonValue; edges: Prisma.InputJsonValue };
  const { count } = await db.workflow.updateMany({ where: { id: workflowId, workspaceId: ctx.workspace.id, updatedAt }, data: { nodes, edges, undo: Prisma.DbNull, explanation: asJson(explanationOf(explanation)?.before) ?? Prisma.DbNull, ...nextRevision(), ...remember(requestId, '') } });
  if (count === 0) throw new ConflictError(CHANGED_ELSEWHERE);
  return getBuilderView(ctx.workspace.id, workflowId);
}

/**
 * Runs the saved draft on real input. Uses test mode: reviews are approved
 * automatically, and records, leads and outgoing requests are skipped. `runId`
 * is the id for the run: when it exists already, this is a repeat.
 */
export async function startPracticeRun(ctx: WorkspaceContext, workflowId: string, submitted: unknown, runId?: string) {
  if (runId && (await db.workflowRun.count({ where: { id: runId, workspaceId: ctx.workspace.id } })) > 0) return { ok: true as const, runId };
  const workflow = await loadWorkflow(ctx.workspace.id, workflowId);
  const check = checkWorkflowForPublish(workflow.nodes, workflow.edges);
  if (check.errors.length > 0) throw new InputError(`This can't run yet: ${check.errors[0]}`);
  const validation = validateInputs(check.fields, submitted);
  if (!validation.ok) return { ok: false as const, fieldErrors: validation.fieldErrors };

  const nodes = injectInputs(check.nodes, validation.values);
  const run = await db.workflowRun.create({
    data: {
      id: runId,
      workspaceId: ctx.workspace.id,
      workflowId,
      userId: ctx.userId,
      source: 'test',
      scope: 'full',
      status: 'running',
      nodeDetails: [],
      definition: asJson({ nodes, edges: check.edges }),
      inputs: asJson(inputsForHistory(check.fields, validation.values)),
    },
    select: { id: true },
  });
  await dispatchOrMarkFailed({ runId: run.id, workspaceId: ctx.workspace.id, workflowId, nodes, edges: check.edges, scope: 'full', targetNodeIds: [] });
  return { ok: true as const, runId: run.id };
}

/** Lets workspace API keys run a published app, leaving its other settings alone. Only an Admin may. */
export async function allowApiKeys(ctx: WorkspaceContext, workflowId: string) {
  if (!hasRole(ctx.role, 'ADMIN')) return false;
  const app = await db.workflowApp.findFirst({ where: { workflowId, workspaceId: ctx.workspace.id }, select: { id: true } });
  if (!app) throw new NotFoundError('App not found.');
  const now = await getTriggerSettings(ctx.workspace.id, app.id);
  const result = await updateTriggerSettings({ workspaceId: ctx.workspace.id, userId: ctx.userId }, app.id, {
    apiEnabled: true,
    mcpEnabled: now.mcpEnabled,
    scheduleInterval: now.scheduleInterval as 'hourly' | 'daily' | 'weekly' | null,
    scheduleInputs: now.scheduleInputs,
  });
  return result.ok;
}

export const publishDraftSchema = z.object({
  name: z.string(),
  description: z.string().default(''),
  apiEnabled: z.boolean().default(false),
  acknowledgeBreaking: z.boolean().optional(),
  revision: z.string().max(60).optional(), // the one the person sees and wants to publish
});

export type PublishDraftOutcome = { ok: true; view: BuilderView } | { ok: false; error: string } | { ok: false; breaking: string[] };

/** Publishes from the guided screen, which only asks for a name. */
export async function publishDraft(ctx: WorkspaceContext, workflowId: string, input: z.output<typeof publishDraftSchema>): Promise<PublishDraftOutcome> {
  const { explanation, revision } = await loadWorkflow(ctx.workspace.id, workflowId);
  if (input.revision !== undefined && input.revision !== revision) throw new ConflictError(CHANGED_ELSEWHERE);
  // What was chosen elsewhere for a published app stays.
  const before = await db.workflowApp.findFirst({ where: { workflowId, workspaceId: ctx.workspace.id }, select: { icon: true, layout: true, description: true } });
  const outcome = await publishAndTest(ctx, workflowId, {
    name: input.name,
    description: cut(input.description || descriptionFrom(explanation, before?.description), 280),
    ...(before ? ({ icon: before.icon, layout: before.layout } as Pick<PublishSettings, 'icon' | 'layout'>) : {}),
    acknowledgeBreaking: input.acknowledgeBreaking,
  }, { sameName: true });
  if (!outcome.ok) return 'breaking' in outcome ? outcome : { ok: false, error: outcome.errors.join(' ') };
  // The app is live already: a problem here must not report the publish as
  // failed. The view says whether API keys can use it.
  if (input.apiEnabled) await allowApiKeys(ctx, workflowId).catch((error) => logger.error('Turning on API access failed', { workflowId, error }));
  return { ok: true, view: await getBuilderView(ctx.workspace.id, workflowId) };
}
