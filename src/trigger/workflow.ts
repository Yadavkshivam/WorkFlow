import { task, logger } from "@trigger.dev/sdk/v3";
import { db } from "@/lib/db";
import { executeRun, type ExecuteRunPayload } from "@/lib/execution/run-executor";

// Runs a workflow (canvas run, app run, scheduled/API/MCP run, test run) with
// the same loop as local development. A run that stops at a human review step
// ends here with status "waiting"; the reviewer's decision triggers this task
// again with resume: true, which continues from the saved step outputs.
export const executeWorkflowTask = task({
  id: "execute-workflow",
  maxDuration: 300,
  // Step failures are recorded on the run and can be retried from the failed
  // step in the app, so the task itself does not retry the whole graph.
  retry: { maxAttempts: 1 },
  // A task stopped from outside (time limit, crash) never reaches executeRun's
  // own error handling; mark the run failed so it can be retried in the app
  // instead of showing "running" forever.
  onFailure: async ({ payload, error }: { payload: ExecuteRunPayload; error: unknown }) => {
    const message = error instanceof Error ? error.message : String(error);
    logger.error("Workflow execution stopped", { runId: payload.runId, error: message });
    await db.workflowRun.updateMany({
      where: { id: payload.runId, workspaceId: payload.workspaceId, workflowId: payload.workflowId, status: "running", attempt: payload.attempt },
      data: { status: "failed", completedAt: new Date() },
    });
  },
  run: async (payload: ExecuteRunPayload) => {
    logger.info("Workflow execution started", {
      workflowId: payload.workflowId,
      runId: payload.runId,
      resume: Boolean(payload.resume),
    });

    // executeRun re-checks that the run belongs to this workspace and workflow.
    const result = await executeRun(payload);

    logger.info("Workflow execution finished", {
      workflowId: payload.workflowId,
      runId: payload.runId,
      status: result.status,
      waitingFor: result.waiting.map((item) => item.nodeId),
    });

    return { status: result.status, error: result.error ?? null };
  },
});
