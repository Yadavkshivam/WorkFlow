import { task, logger } from "@trigger.dev/sdk/v3";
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
