'use server';

import type { Edge, Node } from '@xyflow/react';
import { z } from 'zod';
import { db } from '@/lib/db';
import { requireWorkspace } from '@/lib/auth/workspace';
import { actionError } from '@/lib/action-result';
import { NotFoundError } from '@/lib/errors';
import { workflowEdgeSchema, workflowNodeSchema } from '@/lib/workflow-schema';
import { designWorkflow, type DesignResult } from '@/modules/apps/designer';
import { ExtractionError } from '@/integrations/ai/invoice-extractor';

const assistSchema = z.object({
  request: z.string().trim().min(3, 'Describe what the workflow should do.').max(4_000, 'Keep the request under 4,000 characters.'),
  mode: z.enum(['create', 'modify']),
  nodes: z.array(workflowNodeSchema).max(200),
  edges: z.array(workflowEdgeSchema).max(500),
  history: z.array(z.string().max(4_000)).max(10).default([]),
});

export type AssistResult = DesignResult;

// Designs a workflow (or changes the current one) from a plain-language
// request. Nothing is saved here: the canvas shows the result and the user
// applies it, after which the normal autosave stores it.
export async function assistWorkflow(workflowId: string, input: z.input<typeof assistSchema>) {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const parsed = assistSchema.parse(input);

    const workflow = await db.workflow.findFirst({ where: { id: workflowId, workspaceId: ctx.workspace.id }, select: { id: true, name: true } });
    if (!workflow) throw new NotFoundError('Workflow not found.');

    const data = await designWorkflow(ctx, { ...parsed, name: workflow.name, nodes: parsed.nodes as Node[], edges: parsed.edges as Edge[] });
    return { ok: true as const, data };
  } catch (error) {
    // AI errors carry user-safe messages (bad key, busy, refused).
    if (error instanceof ExtractionError) return { ok: false as const, error: error.message };
    return actionError(error, 'Workflow assistant failed');
  }
}
