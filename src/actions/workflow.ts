'use server';

import { db } from "@/lib/db";
import { revalidatePath } from "next/cache";
import type { Edge, Node } from "@xyflow/react";
import { buildSampleWorkflowGraph } from "@/lib/sample-workflow";
import { requireWorkspace } from "@/lib/auth/workspace";
import { recordAudit } from "@/lib/audit";
import { Prisma } from "@prisma/client";
import { asJson } from '@/lib/json';

function revalidateWorkflowPages(workflowId?: string) {
  if (workflowId) revalidatePath(`/workflow/${workflowId}`);
  revalidatePath('/w', 'layout');
}

export async function createWorkflow(name: string) {
  const { userId, workspace } = await requireWorkspace('OPERATOR');

  const workflow = await db.workflow.create({
    data: {
      workspaceId: workspace.id,
      userId,
      name,
      nodes: [
        {
          id: "request-inputs",
          type: "requestInputs",
          position: { x: 120, y: 320 },
          deletable: false,
          data: { fields: [] },
        },
        {
          id: "response",
          type: "responseNode",
          position: { x: 820, y: 320 },
          deletable: false,
          data: {},
        },
      ],
      edges: [],
    }
  });

  revalidateWorkflowPages();
  return workflow.id;
}

export async function deleteWorkflow(id: string) {
  const { userId, workspace } = await requireWorkspace('OPERATOR');

  await db.$transaction(async (tx) => {
    const { count } = await tx.workflow.deleteMany({
      where: { id, workspaceId: workspace.id }
    });

    if (count > 0) {
      await recordAudit(
        { workspaceId: workspace.id, actorId: userId, action: 'workflow.deleted', targetType: 'workflow', targetId: id },
        tx
      );
    }
  });

  revalidateWorkflowPages();
}

export async function renameWorkflow(id: string, name: string) {
  const { workspace } = await requireWorkspace('OPERATOR');

  await db.workflow.updateMany({
    where: { id, workspaceId: workspace.id },
    data: {
      name
    }
  });

  revalidateWorkflowPages();
}

export async function updateWorkflow(id: string, nodes: Node[], edges: Edge[]) {
  const { workspace } = await requireWorkspace('OPERATOR');

  await db.workflow.updateMany({
    where: { id, workspaceId: workspace.id },
    data: {
      nodes: asJson(nodes),
      edges: asJson(edges),
      undo: Prisma.DbNull,
    }
  });

  revalidateWorkflowPages(id);
}

export async function seedSampleWorkflow() {
  const { userId, workspace } = await requireWorkspace('OPERATOR');

  const existingWorkflow = await db.workflow.findFirst({
    where: { workspaceId: workspace.id },
    select: { id: true },
  });

  if (existingWorkflow) {
    return existingWorkflow.id;
  }

  const { name, nodes, edges } = buildSampleWorkflowGraph();

  const workflow = await db.workflow.create({
    data: {
      workspaceId: workspace.id,
      userId,
      name,
      nodes: asJson(nodes),
      edges: asJson(edges),
    }
  });

  return workflow.id;
}
