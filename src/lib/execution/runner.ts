import 'server-only';
import { tasks } from '@trigger.dev/sdk/v3';
import type { Edge, Node } from '@xyflow/react';
import { db } from '@/lib/db';
import type { executeWorkflowTask } from '@/trigger/workflow';
import { runInBackground, runNowAndKeepAlive } from '@/lib/background';
import { ConflictError, NotFoundError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { executeRun, type ExecuteRunPayload } from './run-executor';

export type WorkflowRunScope = 'full' | 'partial' | 'single';

export type DispatchPayload = {
  runId: string;
  workspaceId: string;
  workflowId: string;
  nodes?: Node[];
  edges?: Edge[];
  scope: WorkflowRunScope;
  targetNodeIds: string[];
  resume?: boolean;
  // Start now instead of after the response (the caller waits for the result, e.g. MCP).
  immediate?: boolean;
};

// Kept for callers that run a workflow in this process directly.
export async function runWorkflowInline(payload: ExecuteRunPayload) {
  try {
    await executeRun(payload);
  } catch {
    // executeRun already recorded the failure on the run.
  }
}

// Starts (or continues) a WorkflowRun: on Trigger.dev when configured, where
// runs get retries and can take longer; otherwise in the background of this
// request (local development).
export async function dispatchWorkflowRun(payload: DispatchPayload): Promise<{ triggerRunId?: string }> {
  const { attempt } = await db.workflowRun.findFirstOrThrow({
    where: { id: payload.runId, workspaceId: payload.workspaceId },
    select: { attempt: true },
  });
  if (!process.env.TRIGGER_PROJECT_REF) {
    if (payload.immediate) runNowAndKeepAlive(`Workflow run ${payload.runId}`, () => runWorkflowInline({ ...payload, attempt }));
    else runInBackground(`Workflow run ${payload.runId}`, () => runWorkflowInline({ ...payload, attempt }));
    return {};
  }

  // Resumed runs read the graph from the run's snapshot, which keeps the payload small.
  const handle = await tasks.trigger<typeof executeWorkflowTask>(
    'execute-workflow',
    payload.resume ? { ...payload, attempt, nodes: undefined, edges: undefined } : { ...payload, attempt }
  );
  return { triggerRunId: handle.id };
}

// When a paused or retried run cannot be handed to the worker, mark it failed
// (keeping its saved state and review decisions) so it can be retried later
// instead of sitting in "running" forever.
export async function dispatchOrMarkFailed(payload: DispatchPayload) {
  try {
    return await dispatchWorkflowRun(payload);
  } catch (error) {
    await db.workflowRun.updateMany({
      where: { id: payload.runId, workspaceId: payload.workspaceId, status: 'running' },
      data: { status: 'failed', completedAt: new Date() },
    });
    throw error;
  }
}

/** A running run that has saved no progress for this long is treated as dead. */
export const STALE_RUN_MINUTES = 15;

/**
 * Fails runs left "running" by a process that was killed (a web function
 * hitting its time limit, a crashed worker), so they can be retried. Every
 * progress save touches updatedAt, and so does executeRun every minute while a
 * step is running. A run
 * still queued on Trigger.dev can be failed too; executeRun then skips it.
 */
export async function failStaleRuns(now = new Date()) {
  const cutoff = new Date(now.getTime() - STALE_RUN_MINUTES * 60_000);
  const { count } = await db.workflowRun.updateMany({
    where: { status: 'running', updatedAt: { lt: cutoff } },
    data: { status: 'failed', completedAt: now },
  });
  if (count > 0) logger.warn('Marked stuck workflow runs as failed', { count });
  return count;
}

// Retry from the failed step: finished steps keep their outputs and are not
// run again, so side effects (HTTP calls, saved records) are not repeated.
export async function retryRun(workspaceId: string, runId: string) {
  const run = await db.workflowRun.findFirst({
    where: { id: runId, workspaceId },
    select: { id: true, workflowId: true, status: true, scope: true, state: true },
  });
  if (!run) throw new NotFoundError('Run not found.');
  if (run.status !== 'failed') throw new ConflictError('Only failed runs can be retried.');
  if (run.scope !== 'full') throw new ConflictError('Only full runs can be retried; run the selected steps again instead.');

  const { count } = await db.workflowRun.updateMany({
    where: { id: runId, workspaceId, status: 'failed' },
    data: { status: 'running', attempt: { increment: 1 }, completedAt: null, duration: null },
  });
  if (count === 0) throw new ConflictError('This run is already being retried.');

  await dispatchOrMarkFailed({
    runId,
    workspaceId,
    workflowId: run.workflowId,
    scope: run.scope,
    targetNodeIds: [],
    resume: Boolean(run.state),
  });
}
