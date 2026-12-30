'use server';

import { revalidatePath } from 'next/cache';
import type { Edge, Node } from '@xyflow/react';
import { z } from 'zod';
import { requireWorkspace } from '@/lib/auth/workspace';
import { actionError } from '@/lib/action-result';
import { workflowEdgeSchema, workflowNodeSchema } from '@/lib/workflow-schema';
import { ExtractionError } from '@/integrations/ai/invoice-extractor';
import { buildFromRequest, buildSchema, publishDraft, publishDraftSchema, restoreDraft } from '@/modules/apps/builder';

const graphSchema = z.object({ nodes: z.array(workflowNodeSchema).max(200), edges: z.array(workflowEdgeSchema).max(500) });

function failure(error: unknown, label: string) {
  // AI errors carry user-safe messages (bad key, busy, refused).
  if (error instanceof ExtractionError) return { ok: false as const, error: error.message };
  return actionError(error, label);
}

export async function describeProblem(input: z.input<typeof buildSchema>) {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const data = await buildFromRequest(ctx, buildSchema.parse(input));
    revalidatePath('/w', 'layout');
    return { ok: true as const, data };
  } catch (error) {
    return failure(error, 'Building from a description failed');
  }
}

export async function undoChange(workflowId: string, graph: z.input<typeof graphSchema>) {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const parsed = graphSchema.parse(graph);
    return { ok: true as const, data: await restoreDraft(ctx, workflowId, { nodes: parsed.nodes as Node[], edges: parsed.edges as Edge[] }) };
  } catch (error) {
    return failure(error, 'Undoing a change failed');
  }
}

export async function publishFromBuilder(workflowId: string, input: z.input<typeof publishDraftSchema>) {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const outcome = await publishDraft(ctx, workflowId, publishDraftSchema.parse(input));
    if (!outcome.ok) return outcome;
    revalidatePath(`/workflow/${workflowId}`);
    revalidatePath('/w', 'layout');
    return { ok: true as const, data: outcome.view };
  } catch (error) {
    return failure(error, 'Publishing from the builder failed');
  }
}
