'use server';

import { db } from "@/lib/db";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth/workspace";

export async function getWorkflowRuns(workflowId: string) {
  const { workspace } = await requireWorkspace('VIEWER');

  return await db.workflowRun.findMany({
    where: {
      workflowId,
      workspaceId: workspace.id,
    },
    orderBy: {
      startedAt: 'desc'
    }
  });
}

export async function createWorkflowRun(workflowId: string, scope: 'full' | 'partial' | 'single', nodeDetails: any) {
  const { userId, workspace } = await requireWorkspace('OPERATOR');

  const workflow = await db.workflow.findFirst({
    where: { id: workflowId, workspaceId: workspace.id },
    select: { id: true },
  });
  if (!workflow) throw new Error("Workflow not found");

  const run = await db.workflowRun.create({
    data: {
      workspaceId: workspace.id,
      workflowId,
      userId,
      scope,
      status: 'running',
      nodeDetails: nodeDetails as any
    }
  });

  revalidatePath(`/workflow/${workflowId}`);
  return run;
}

export async function completeWorkflowRun(runId: string, status: 'success' | 'failed' | 'partial', duration: number, finalNodeDetails: any) {
  const { workspace } = await requireWorkspace('OPERATOR');

  const run = await db.workflowRun.findFirst({
    where: { id: runId, workspaceId: workspace.id },
    select: { workflowId: true },
  });
  if (!run) return;

  await db.workflowRun.updateMany({
    where: { id: runId, workspaceId: workspace.id },
    data: {
      status,
      duration,
      completedAt: new Date(),
      nodeDetails: finalNodeDetails as any
    }
  });

  revalidatePath(`/workflow/${run.workflowId}`);
  revalidatePath('/w', 'layout');
}
