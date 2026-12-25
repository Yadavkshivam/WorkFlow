'use server';

import { db } from "@/lib/db";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth/workspace";
import { asJson } from '@/lib/json';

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

export async function createWorkflowRun(workflowId: string, scope: 'full' | 'partial' | 'single', nodeDetails: unknown) {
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
      nodeDetails: asJson(nodeDetails)
    }
  });

  revalidatePath(`/workflow/${workflowId}`);
  return run;
}

export async function completeWorkflowRun(runId: string, status: 'success' | 'failed' | 'partial', duration: number, finalNodeDetails: unknown) {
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
      nodeDetails: asJson(finalNodeDetails)
    }
  });

  revalidatePath(`/workflow/${run.workflowId}`);
  revalidatePath('/w', 'layout');
}
