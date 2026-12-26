import { NextResponse } from 'next/server';
import { tasks } from '@trigger.dev/sdk/v3';
import { db } from '@/lib/db';
import type { executeWorkflowTask } from '@/trigger/workflow';
import { executeWorkflowPayloadSchema } from '@/lib/workflow-schema';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { asJson } from '@/lib/json';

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

    const { nodes, edges, workflowId, scope = "full", targetNodeIds = [] } = parsed.data;

    const workflow = await db.workflow.findFirst({
      where: { id: workflowId, workspaceId: workspace.id },
      select: { id: true },
    });
    if (!workflow) {
      return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
    }

    const run = await db.workflowRun.create({
      data: {
        workspaceId: workspace.id,
        workflowId,
        userId,
        scope,
        status: "running",
        nodeDetails: [],
        definition: asJson({ nodes, edges }),
      },
    });

    const handle = await tasks.trigger<typeof executeWorkflowTask>("execute-workflow", {
      runId: run.id,
      workspaceId: workspace.id,
      workflowId,
      nodes,
      edges,
      scope,
      targetNodeIds,
    });

    return NextResponse.json({
      success: true,
      runId: run.id,
      triggerRunId: handle.id,
    });
  } catch (error) {
    return errorResponse(error, "Trigger error:");
  }
}
