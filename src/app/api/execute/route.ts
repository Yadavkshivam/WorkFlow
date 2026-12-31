import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { executeWorkflowPayloadSchema } from '@/lib/workflow-schema';
import { overlayRunOnNodes } from '@/lib/execution/run-view';
import { dispatchOrMarkFailed } from '@/lib/execution/runner';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import type { Edge, Node } from '@xyflow/react';
import { asJson } from '@/lib/json';
import { hasRole } from '@/lib/auth/roles';
import { maskSecrets } from '@/lib/execution/mask-secrets';

// Allow large request bodies (images as Base64 can be several MB)
export const maxDuration = 60;
export const runtime = 'nodejs';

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
        definition: asJson({ nodes, edges }),
      },
    });

    const { triggerRunId } = await dispatchOrMarkFailed({
      runId: run.id,
      workspaceId: workspace.id,
      workflowId,
      nodes: nodes as Node[],
      edges: edges as Edge[],
      scope: normalizedScope,
      targetNodeIds: filteredTargetIds,
    });

    return NextResponse.json({
      success: true,
      runId: run.id,
      ...(triggerRunId ? { triggerRunId } : {}),
    });

  } catch (error) {
    return errorResponse(error, "Execution error:");
  }
}

export async function GET(req: Request) {
  try {
    const { workspace, role } = await requireWorkspace('VIEWER');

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
    const savedNodes = definition?.nodes ?? run.workflow.nodes;
    // Who may not change a workflow doesn't get the keys in it.
    const baseNodes = hasRole(role, 'OPERATOR') ? savedNodes : maskSecrets(savedNodes);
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
