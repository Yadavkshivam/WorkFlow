import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { executeWorkflowPayloadSchema } from '@/lib/workflow-schema';
import { tasks } from '@trigger.dev/sdk/v3';
import type { executeWorkflowTask } from '@/trigger/workflow';
import {
  asOutput,
  buildExecutionPlan,
  canonicalNodeType,
  executeLocalNode,
  preview,
  serializeOutputs,
  type NodeLog,
  type RuntimeOutput,
} from '@/lib/execution/engine';
import { overlayRunOnNodes } from '@/lib/execution/run-view';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { runInBackground } from '@/lib/background';
import type { Edge, Node } from '@xyflow/react';

// Allow large request bodies (images as Base64 can be several MB)
export const maxDuration = 60;
export const runtime = 'nodejs';

async function runLocalWorkflowInBackground(payload: {
  runId: string;
  workspaceId: string;
  nodes: Node[];
  edges: Edge[];
  scope: 'full' | 'partial' | 'single';
  targetNodeIds: string[];
}) {
  const startedAt = Date.now();
  const runWhere = { id: payload.runId, workspaceId: payload.workspaceId };

  try {
    const { nodeById, waves } = buildExecutionPlan(
      payload.nodes,
      payload.edges,
      { targetNodeIds: payload.scope === 'full' ? undefined : payload.targetNodeIds }
    );
    const outputs = new Map<string, RuntimeOutput>();
    const nodeDetails = new Map<string, NodeLog>();

    // Progress and outputs live on the run only; the saved workflow is never mutated here.
    const persistProgress = async (runStatus: 'running' | 'partial' | 'success' | 'failed' = 'running') => {
      await db.workflowRun.updateMany({
        where: runWhere,
        data: {
          status: runStatus,
          nodeDetails: [...nodeDetails.values()] as any,
          outputs: serializeOutputs(outputs) as any,
          completedAt: runStatus === 'running' ? null : new Date(),
          duration: runStatus === 'running' ? undefined : Date.now() - startedAt,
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
          status: 'running',
        });
      }

      await persistProgress('running');

      const results = await Promise.all(
        currentWave.map(async (nodeId) => {
          const node = nodeById.get(nodeId);
          if (!node) {
            throw new Error(`Missing node ${nodeId}`);
          }

          const nodeStartedAt = Date.now();

          try {
            const output = asOutput(await executeLocalNode(node, payload.edges, outputs));
            outputs.set(nodeId, output);
            nodeDetails.set(nodeId, {
              id: nodeId,
              name: String(node.data?.label ?? node.type ?? nodeId),
              type: canonicalNodeType(node.type),
              status: 'success',
              duration: Date.now() - nodeStartedAt,
              output: preview(output.output ?? output.Response ?? output.result),
            });

            return { ok: true as const };
          } catch (error: any) {
            nodeDetails.set(nodeId, {
              id: nodeId,
              name: String(node.data?.label ?? node.type ?? nodeId),
              type: canonicalNodeType(node.type),
              status: 'failed',
              duration: Date.now() - nodeStartedAt,
              error: error.message,
            });

            return { ok: false as const, error };
          }
        })
      );

      const failed = results.find((result) => !result.ok);
      if (failed && !failed.ok) {
        await persistProgress('failed');
        throw failed.error;
      }

      await persistProgress('running');
    }

    await persistProgress('success');
  } catch (error: any) {
    const existingRun = await db.workflowRun.findFirst({
      where: runWhere,
      select: { nodeDetails: true },
    });

    const nodeDetails = Array.isArray(existingRun?.nodeDetails) ? existingRun.nodeDetails : [];

    await db.workflowRun.updateMany({
      where: runWhere,
      data: {
        status: 'failed',
        completedAt: new Date(),
        duration: Date.now() - startedAt,
        nodeDetails: nodeDetails.length > 0
          ? nodeDetails
          : [{ id: 'workflow', name: 'Workflow', status: 'failed', error: error.message }] as any,
      },
    });
  }
}

export async function POST(req: Request) {
  try {
    const { userId, workspace } = await requireWorkspace('OPERATOR');

    const body = await req.json();
    const parsed = executeWorkflowPayloadSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json({
        error: "Invalid workflow payload",
        details: parsed.error.flatten(),
      }, { status: 400 });
    }

    const { nodes, edges, workflowId, scope = 'full', targetNodeIds = [] } = parsed.data;

    // The workflow must belong to the caller's workspace; never trust the client-supplied id.
    const workflow = await db.workflow.findFirst({
      where: { id: workflowId, workspaceId: workspace.id },
      select: { id: true },
    });
    if (!workflow) {
      return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
    }

    const normalizedScope = scope === 'single' || scope === 'partial' ? scope : 'full';
    const filteredTargetIds = Array.isArray(targetNodeIds) ? targetNodeIds.filter((id) => typeof id === 'string') : [];

    const run = await db.workflowRun.create({
      data: {
        workspaceId: workspace.id,
        workflowId,
        userId,
        scope: normalizedScope,
        status: 'running',
        nodeDetails: [],
        definition: { nodes, edges } as any,
      },
    });

    // In local/dev setups without a real Trigger.dev project ref, execute inline so
    // the workflow remains testable without a separate worker session.
    if (!process.env.TRIGGER_PROJECT_REF) {
      const localRun: Parameters<typeof runLocalWorkflowInBackground>[0] = {
        runId: run.id,
        workspaceId: workspace.id,
        nodes: nodes as Node[],
        edges: edges as Edge[],
        scope: normalizedScope,
        targetNodeIds: filteredTargetIds,
      };
      runInBackground(`Inline workflow run ${run.id}`, () => runLocalWorkflowInBackground(localRun));

      return NextResponse.json({
        success: true,
        runId: run.id,
      });
    }

    const handle = await tasks.trigger<typeof executeWorkflowTask>('execute-workflow', {
      runId: run.id,
      workspaceId: workspace.id,
      workflowId,
      nodes,
      edges,
      scope: normalizedScope,
      targetNodeIds: filteredTargetIds,
    });

    return NextResponse.json({
      success: true,
      runId: run.id,
      triggerRunId: handle.id,
    });

  } catch (error) {
    return errorResponse(error, "Execution error:");
  }
}

export async function GET(req: Request) {
  try {
    const { workspace } = await requireWorkspace('VIEWER');

    const url = new URL(req.url);
    const runId = url.searchParams.get('runId');

    if (!runId) {
      return NextResponse.json({ error: "runId is required" }, { status: 400 });
    }

    const run = await db.workflowRun.findFirst({
      where: {
        id: runId,
        workspaceId: workspace.id,
      },
      include: {
        workflow: { select: { id: true, nodes: true, edges: true } },
      },
    });

    if (!run) {
      return NextResponse.json({ error: "Run not found" }, { status: 404 });
    }

    // Prefer the graph this run executed; fall back for runs created before snapshots existed.
    const definition = (run.definition ?? null) as { nodes?: unknown; edges?: unknown } | null;
    const baseNodes = definition?.nodes ?? run.workflow.nodes;
    const baseEdges = definition?.edges ?? run.workflow.edges;

    return NextResponse.json({
      success: true,
      run: {
        id: run.id,
        status: run.status,
        scope: run.scope,
        duration: run.duration,
        startedAt: run.startedAt,
        completedAt: run.completedAt,
        nodeDetails: run.nodeDetails,
      },
      workflow: {
        id: run.workflow.id,
        nodes: overlayRunOnNodes(baseNodes, run.nodeDetails, run.outputs),
        edges: baseEdges,
      },
    });
  } catch (error) {
    return errorResponse(error, "Run status error:");
  }
}
