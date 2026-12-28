'use server';

import { db } from "@/lib/db";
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
