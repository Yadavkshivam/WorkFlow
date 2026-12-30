'use server';

import { revalidatePath } from 'next/cache';
import type { Edge, Node } from '@xyflow/react';
import { z } from 'zod';
import { requireWorkspace } from '@/lib/auth/workspace';
import { actionError } from '@/lib/action-result';
import { logger } from '@/lib/logger';
import { workflowEdgeSchema, workflowNodeSchema } from '@/lib/workflow-schema';
import { ExtractionError } from '@/integrations/ai/invoice-extractor';
import { publishWorkflowApp } from '@/actions/apps';
import { allowInChrome, buildFromRequest, getBuilderView, restoreDraft } from '@/modules/apps/builder';

const buildSchema = z.object({
  workflowId: z.string().min(1).optional(),
  request: z.string().trim().min(3).max(4_000),
  history: z.array(z.string().max(4_000)).max(10).default([]),
  lastRunId: z.string().min(1).optional(),
});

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

export async function publishFromBuilder(workflowId: string, input: { name: string; description: string; inChrome: boolean; acknowledgeBreaking?: boolean }) {
  const outcome = await publishWorkflowApp(workflowId, {
    name: input.name,
    description: input.description.slice(0, 280),
    acknowledgeBreaking: input.acknowledgeBreaking,
  });
  if (!outcome.ok) {
    if ('breaking' in outcome) return { ok: false as const, breaking: outcome.breaking };
    return { ok: false as const, error: 'errors' in outcome ? outcome.errors.join(' ') : outcome.error };
  }
  try {
    const ctx = await requireWorkspace('OPERATOR');
    // The app is live already: a problem here must not report the publish as
    // failed. The returned view says whether Chrome access is on.
    if (input.inChrome) await allowInChrome(ctx, workflowId).catch((error) => logger.error('Turning on Chrome access failed', { workflowId, error }));
    revalidatePath('/w', 'layout');
    return { ok: true as const, data: await getBuilderView(ctx.workspace.id, workflowId) };
  } catch (error) {
    return failure(error, 'Finishing publish from the builder failed');
  }
}
