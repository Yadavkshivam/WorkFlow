import 'server-only';
import type { Prisma } from '@prisma/client';
import type { Edge, Node } from '@xyflow/react';
import { db } from '@/lib/db';
import {
  runGraph,
  serializeOutputs,
  type NodeLog,
  type ReviewDecision,
  type RunState,
} from '@/lib/execution/engine';

// Executes a WorkflowRun row. Kept free of Next.js imports so the Trigger.dev
// task can use it too. All progress lives on the run row; the saved workflow
// is never changed by a run.

export type ExecuteRunPayload = {
  runId: string;
  workspaceId: string;
  workflowId: string;
  // Optional: when left out, the graph is read from the run's definition snapshot.
  nodes?: Node[];
  edges?: Edge[];
  scope?: 'full' | 'partial' | 'single';
  targetNodeIds?: string[];
  // Continue from the saved state (after a review decision or for a retry).
  resume?: boolean;
  // The run's attempt this work was started for. Missing only on jobs queued
  // before attempts existed.
  attempt?: number;
};

/** The run was failed or retried while this worker was queued or busy. */
class RunSupersededError extends Error {
  constructor(runId: string) {
    super(`Run ${runId} is no longer this worker's to run`);
    this.name = 'RunSupersededError';
  }
}

/** How often a run that is waiting for a step says it is still alive. */
const HEARTBEAT_MS = 60_000;
/** A step that takes longer than this is not waited for any more: it hangs. */
const LONGEST_STEP_MS = 2 * 60 * 60_000;

const SKIPPED = { status: 'skipped' as const, waiting: [], error: undefined };

function json(value: unknown) {
  return value as Prisma.InputJsonValue;
}

export async function executeRun(payload: ExecuteRunPayload, { heartbeatMs = HEARTBEAT_MS, longestStepMs = LONGEST_STEP_MS } = {}) {
  const runWhere = { id: payload.runId, workspaceId: payload.workspaceId, workflowId: payload.workflowId };
  const run = await db.workflowRun.findFirst({
    where: runWhere,
    select: {
      status: true,
      attempt: true,
      startedAt: true,
      definition: true,
      state: true,
      source: true,
      scope: true,
      appVersion: { select: { appId: true } },
      reviews: { where: { status: { in: ['APPROVED', 'REJECTED'] } }, select: { nodeId: true, status: true, value: true } },
    },
  });
  if (!run) throw new Error(`Run ${payload.runId} not found in workspace ${payload.workspaceId}`);
  // Queued so long that the stale-run sweep failed it, and maybe retried since:
  // running it now would repeat its HTTP calls and saved records.
  const attempt = payload.attempt ?? run.attempt;
  if (run.status !== 'running' || run.attempt !== attempt) return SKIPPED;
  // Every write is conditional on the run still being ours.
  const ownRun = { ...runWhere, status: 'running' as const, attempt };

  const definition = (run.definition ?? {}) as { nodes?: Node[]; edges?: Edge[] };
  const nodes = payload.nodes ?? definition.nodes ?? [];
  const edges = payload.edges ?? definition.edges ?? [];
  const scope = payload.scope ?? run.scope;
  const decisions: Record<string, ReviewDecision> = Object.fromEntries(
    run.reviews.map((review) => [review.nodeId, { approved: review.status === 'APPROVED', value: review.value }])
  );
  const initial = payload.resume ? ((run.state ?? undefined) as RunState | undefined) : undefined;
  const startedAt = run.startedAt.getTime();

  const runUpdate = (status: 'running' | 'success' | 'failed' | 'waiting', details: NodeLog[], state?: RunState) => {
    const done = status !== 'running';
    return {
      where: ownRun,
      data: {
        status,
        nodeDetails: json(details),
        ...(state ? { state: json(state), outputs: json(serializeOutputs(new Map(Object.entries(state.outputs)))) } : {}),
        completedAt: done && status !== 'waiting' ? new Date() : null,
        duration: done ? Date.now() - startedAt : null,
      },
    };
  };
  let lastProgress = Date.now();
  const save = async (status: 'running' | 'success' | 'failed' | 'waiting', details: NodeLog[], state?: RunState) => {
    const { count } = await db.workflowRun.updateMany(runUpdate(status, details, state));
    if (count === 0) throw new RunSupersededError(payload.runId);
    lastProgress = Date.now();
  };

  // Progress is saved between steps only. While a slow step runs, this keeps
  // failStaleRuns from taking the run for dead; when the process dies, or the
  // step hangs, it stops, and the run is failed as before.
  const heartbeat = setInterval(() => {
    if (Date.now() - lastProgress > longestStepMs) return clearInterval(heartbeat);
    void db.workflowRun.updateMany({ where: ownRun, data: { updatedAt: new Date() } }).catch(() => {}); // the next one may work
  }, heartbeatMs);
  heartbeat.unref();

  try {
    const result = await runGraph(nodes, edges, {
      targetNodeIds: scope === 'full' ? undefined : payload.targetNodeIds,
      initial,
      runtime: {
        workspaceId: payload.workspaceId,
        workflowId: payload.workflowId,
        runId: payload.runId,
        appId: run.appVersion?.appId ?? null,
        mode: run.source === 'test' ? 'test' : 'normal',
        decisions,
      },
      onProgress: (details, state) => save('running', details, state),
    });

    if (result.status === 'waiting') {
      // The run becomes "waiting" in the same transaction that creates its
      // reviews, so a decision can never arrive while the run still says "running".
      await db.$transaction(async (tx) => {
        const { count } = await tx.workflowRun.updateMany(runUpdate('waiting', result.details, result.state));
        if (count === 0) throw new RunSupersededError(payload.runId);
        await tx.workflowReview.createMany({
          data: result.waiting.map((item) => ({
            workspaceId: payload.workspaceId,
            runId: payload.runId,
            nodeId: item.nodeId,
            title: item.title.slice(0, 200),
            instructions: item.instructions.slice(0, 2_000) || null,
            value: json(item.value ?? null),
          })),
          skipDuplicates: true,
        });
      });
      return result;
    }
    await save(result.status, result.details, result.state);
    return result;
  } catch (error) {
    if (error instanceof RunSupersededError) return SKIPPED;
    // Graph errors (cycles, missing nodes) happen before any step runs; other
    // errors (e.g. saving progress) can come mid-run. Keep the steps already
    // recorded so the history still shows what finished, and add the error.
    const message = error instanceof Error ? error.message : String(error);
    const current = await db.workflowRun.findFirst({ where: runWhere, select: { nodeDetails: true } }).catch(() => null);
    const recorded = (Array.isArray(current?.nodeDetails) ? current.nodeDetails : []) as unknown as NodeLog[];
    const kept = recorded.map((detail) => (detail?.status === 'running' ? { ...detail, status: 'failed' as const } : detail));
    await save('failed', [...kept, { id: 'workflow', name: 'Workflow', type: 'workflow', status: 'failed', error: message }]).catch((saveError) => {
      if (!(saveError instanceof RunSupersededError)) throw saveError;
    });
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
}
