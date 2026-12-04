import { batch, task, logger } from "@trigger.dev/sdk/v3";
import type { Edge, Node } from "@xyflow/react";
import { db } from "@/lib/db";
import {
  asOutput,
  buildCropPayload,
  buildExecutionPlan,
  buildGroqPayload,
  canonicalNodeType,
  executeLocalNode,
  preview,
  serializeOutputs,
  type NodeLog,
  type RuntimeOutput,
} from "@/lib/execution/engine";
import { cropImageTask } from "./cropImage";
import { groqTask } from "./groq";

export const executeWorkflowTask = task({
  id: "execute-workflow",
  maxDuration: 300,
  run: async (payload: {
    runId: string;
    workspaceId: string;
    workflowId: string;
    nodes: Node[];
    edges: Edge[];
    scope?: "full" | "partial" | "single";
    targetNodeIds?: string[];
  }) => {
    const startedAt = Date.now();
    logger.info("Workflow execution started", {
      workflowId: payload.workflowId,
      runId: payload.runId,
      nodeCount: payload.nodes.length,
      edgeCount: payload.edges.length,
    });

    // Re-check tenancy inside the job: the run must exist in this workspace for this workflow.
    const runWhere = {
      id: payload.runId,
      workflowId: payload.workflowId,
      workspaceId: payload.workspaceId,
    };
    const ownedRun = await db.workflowRun.findFirst({ where: runWhere, select: { id: true } });
    if (!ownedRun) {
      throw new Error(`Run ${payload.runId} not found in workspace ${payload.workspaceId}`);
    }

    try {
      const { nodeById, executionSet, runnableChildren, waves } = buildExecutionPlan(
        payload.nodes,
        payload.edges,
        { targetNodeIds: payload.scope === "full" ? undefined : payload.targetNodeIds }
      );
      const outputs = new Map<string, RuntimeOutput>();
      const nodeDetails = new Map<string, NodeLog>();
      const logs: string[] = [];

      // Progress and outputs live on the run only; the saved workflow is never mutated here.
      const persistProgress = async () => {
        const details = [...nodeDetails.values()];
        await db.workflowRun.updateMany({
          where: runWhere,
          data: {
            status: details.some((detail) => detail.status === "running") ? "running" : "partial",
            nodeDetails: details as any,
            outputs: serializeOutputs(outputs) as any,
          },
        });
      };

      for (const currentWave of waves) {
        for (const nodeId of currentWave) {
          const node = nodeById.get(nodeId);
          if (!node) continue;
          nodeDetails.set(nodeId, {
            id: nodeId,
            name: String(node.data?.label ?? node.type ?? nodeId),
            type: canonicalNodeType(node.type),
            status: "running",
          });
        }
        await persistProgress();

        const localNodeIds = currentWave.filter((nodeId) => {
          const node = nodeById.get(nodeId);
          const type = canonicalNodeType(node?.type);
          return type === "requestInputs" || type === "responseNode";
        });
        const taskNodes = currentWave.filter((nodeId) => !localNodeIds.includes(nodeId));

        for (const nodeId of localNodeIds) {
          const node = nodeById.get(nodeId);
          if (!node) continue;

          const nodeStartedAt = Date.now();
          try {
            const output = asOutput(await executeLocalNode(node, payload.edges, outputs));
            outputs.set(nodeId, output);
            nodeDetails.set(nodeId, {
              id: nodeId,
              name: String(node.data?.label ?? node.type ?? nodeId),
              type: canonicalNodeType(node.type),
              status: "success",
              duration: Date.now() - nodeStartedAt,
              output: preview(output.output ?? output.Response ?? output.result),
            });
          } catch (error: any) {
            nodeDetails.set(nodeId, {
              id: nodeId,
              name: String(node.data?.label ?? node.type ?? nodeId),
              type: canonicalNodeType(node.type),
              status: "failed",
              duration: Date.now() - nodeStartedAt,
              error: error.message,
            });
            await persistProgress();
            throw error;
          }
        }

        if (taskNodes.length > 0) {
          const nodeStartTimes = new Map(taskNodes.map((nodeId) => [nodeId, Date.now()]));
          const batchResult = await batch.triggerByTaskAndWait([
            ...taskNodes.map((nodeId) => {
              const node = nodeById.get(nodeId);
              if (!node) {
                throw new Error(`Missing node ${nodeId}`);
              }

              if (canonicalNodeType(node.type) === "groqNode") {
                return {
                  task: groqTask,
                  payload: buildGroqPayload(node, payload.edges, outputs),
                };
              }

              if (canonicalNodeType(node.type) === "cropImageNode") {
                return {
                  task: cropImageTask,
                  payload: buildCropPayload(node, payload.edges, outputs),
                };
              }

              throw new Error(`Unsupported executable node type: ${node.type}`);
            }),
          ]);

          for (let index = 0; index < batchResult.runs.length; index += 1) {
            const run = batchResult.runs[index];
            const nodeId = taskNodes[index];
            const node = nodeById.get(nodeId);
            const duration = Date.now() - (nodeStartTimes.get(nodeId) ?? Date.now());

            if (!node) continue;

            if (!run.ok) {
              nodeDetails.set(nodeId, {
                id: nodeId,
                name: String(node.data?.label ?? node.type ?? nodeId),
                type: canonicalNodeType(node.type),
                status: "failed",
                duration,
                error: String(run.error),
              });
              await persistProgress();
              throw new Error(`Execution failed at node ${nodeId}: ${String(run.error)}`);
            }

            const output = asOutput(run.output);
            outputs.set(nodeId, output);
            nodeDetails.set(nodeId, {
              id: nodeId,
              name: String(node.data?.label ?? node.type ?? nodeId),
              type: canonicalNodeType(node.type),
              status: "success",
              duration,
              output: preview(output.output ?? output.Response ?? output.result),
            });
          }
        }

        for (const nodeId of currentWave) {
          for (const childId of runnableChildren.get(nodeId) ?? []) {
            void childId;
          }
        }

        logs.push(`Completed wave: ${currentWave.join(", ")}`);
        await persistProgress();
      }

      if ([...outputs.keys()].length !== executionSet.size) {
        throw new Error("Workflow did not complete all required nodes.");
      }

      const duration = Date.now() - startedAt;
      const resultOutputs = serializeOutputs(outputs);
      const finalDetails = [...nodeDetails.values()];
      const nodesWithOutputs = payload.nodes.map((node) => {
        const output = outputs.get(node.id);
        const detail = nodeDetails.get(node.id);
        return {
          ...node,
          data: {
            ...node.data,
            output: output?.output ?? output?.Response ?? output?.result ?? node.data?.output,
            executionStatus: detail?.status ?? "idle",
            executionError: detail?.error,
          },
        };
      });

      await db.workflowRun.updateMany({
        where: runWhere,
        data: {
          status: "success",
          duration,
          completedAt: new Date(),
          nodeDetails: finalDetails as any,
          outputs: resultOutputs as any,
        },
      });

      logger.info("Workflow execution completed", {
        workflowId: payload.workflowId,
        runId: payload.runId,
        duration,
      });

      return {
        success: true,
        executedNodeIds: [...executionSet],
        outputs: resultOutputs,
        nodeDetails: finalDetails,
        logs,
        nodes: nodesWithOutputs,
      };
    } catch (error: any) {
      const duration = Date.now() - startedAt;

      await db.workflowRun.updateMany({
        where: runWhere,
        data: {
          status: "failed",
          duration,
          completedAt: new Date(),
          nodeDetails: [{ id: "workflow", name: "Workflow", status: "failed", error: error.message }],
        },
      });

      logger.error("Workflow execution failed", {
        workflowId: payload.workflowId,
        runId: payload.runId,
        error: error.message,
      });

      throw error;
    }
  },
});
