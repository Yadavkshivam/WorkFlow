import 'server-only';
import type { Edge, Node } from '@xyflow/react';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { hasRole } from '@/lib/auth/roles';
import { recordAudit } from '@/lib/audit';
import { db } from '@/lib/db';
import { ConflictError, InputError, NotFoundError } from '@/lib/errors';
import { asJson } from '@/lib/json';
import { buildExecutionPlan, canonicalNodeType } from '@/lib/execution/engine';
import { dispatchOrMarkFailed } from '@/lib/execution/runner';
import { DEFAULT_INPUTS_ID, DEFAULT_RESPONSE_ID } from './assistant-spec';
import { STEP_EXPLANATIONS } from './constants';
import { designWorkflow } from './designer';
import { inputsForHistory, validateInputs, type PublishedField } from './fields';
import { checkWorkflowForPublish, injectInputs } from './graph';
import { getAppRun } from './service';
import { getTriggerSettings, updateTriggerSettings } from './triggers';

// The guided "Create" screen: describe a problem, try the result, say what is
// wrong, publish. It works on ordinary workflows, so anything made here can
// also be opened on the canvas, and the other way round.

export type BuilderStep = { id: string; label: string; does: string };

export type BuilderView = {
  workflowId: string;
  name: string;
  steps: BuilderStep[];
  fields: PublishedField[];
  problems: string[]; // what still stops it from being published
  published: { slug: string; name: string; apiEnabled: boolean } | null;
  // Sent back to undo a change; the server checks it again before saving.
  graph: { nodes: Node[]; edges: Edge[] };
};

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
    select: { id: true, name: true, nodes: true, edges: true, updatedAt: true, app: { select: { slug: true, name: true, isActive: true, apiEnabled: true } } },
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
    steps: describeSteps(check.nodes, check.edges),
    fields: check.fields,
    problems: check.errors,
    published: workflow.app?.isActive ? { slug: workflow.app.slug, name: workflow.app.name, apiEnabled: workflow.app.apiEnabled } : null,
    graph: { nodes: workflow.nodes as unknown as Node[], edges: workflow.edges as unknown as Edge[] },
  };
}

async function lastRunFor(workspaceId: string, workflowId: string, runId: string) {
  const owned = await db.workflowRun.count({ where: { id: runId, workspaceId, workflowId } });
  const run = owned ? await getAppRun(workspaceId, runId, { practice: true }) : null;
  if (!run) return undefined;
  // Files are already replaced by a marker in the saved inputs.
  return JSON.stringify({ inputs: run.inputs, result: run.result, error: run.error }).slice(0, 6_000);
}

/** Builds a new workflow, or changes the one given, and saves it. */
export async function buildFromRequest(
  ctx: WorkspaceContext,
  input: { workflowId?: string; request: string; history: string[]; lastRunId?: string }
) {
  const workspaceId = ctx.workspace.id;

  if (!input.workflowId) {
    // Created only once the design worked, so a failed attempt leaves nothing behind.
    const design = await designWorkflow(ctx, { name: '', request: input.request, mode: 'create', ...startingGraph(), guided: true });
    const workflow = await db.$transaction(async (tx) => {
      const created = await tx.workflow.create({
        data: { workspaceId, userId: ctx.userId, name: design.name, nodes: asJson(design.nodes), edges: asJson(design.edges) },
        select: { id: true },
      });
      await recordAudit({ workspaceId, actorId: ctx.userId, action: 'workflow.created_from_description', targetType: 'workflow', targetId: created.id }, tx);
      return created;
    });
    return { summary: design.summary, view: await getBuilderView(workspaceId, workflow.id) };
  }

  const workflow = await loadWorkflow(workspaceId, input.workflowId);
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
    data: { nodes: asJson(design.nodes), edges: asJson(design.edges) },
  });
  if (count === 0) throw new ConflictError('This workflow was changed somewhere else in the meantime. Reload the page and try again.');
  return { summary: design.summary, view: await getBuilderView(workspaceId, workflow.id) };
}

/** Puts an earlier version of the draft back ("Undo"). */
export async function restoreDraft(ctx: WorkspaceContext, workflowId: string, graph: { nodes: Node[]; edges: Edge[] }) {
  const { count } = await db.workflow.updateMany({
    where: { id: workflowId, workspaceId: ctx.workspace.id },
    data: { nodes: asJson(graph.nodes), edges: asJson(graph.edges) },
  });
  if (count === 0) throw new NotFoundError('Workflow not found.');
  return getBuilderView(ctx.workspace.id, workflowId);
}

/**
 * Runs the saved draft on real input. Uses test mode: reviews are approved
 * automatically, and records, leads and outgoing requests are skipped.
 */
export async function startPracticeRun(ctx: WorkspaceContext, workflowId: string, submitted: unknown) {
  const workflow = await loadWorkflow(ctx.workspace.id, workflowId);
  const check = checkWorkflowForPublish(workflow.nodes, workflow.edges);
  if (check.errors.length > 0) throw new InputError(`This can't run yet: ${check.errors[0]}`);
  const validation = validateInputs(check.fields, submitted);
  if (!validation.ok) return { ok: false as const, fieldErrors: validation.fieldErrors };

  const nodes = injectInputs(check.nodes, validation.values);
  const run = await db.workflowRun.create({
    data: {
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
