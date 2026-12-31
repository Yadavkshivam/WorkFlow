'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireWorkspace } from '@/lib/auth/workspace';
import { actionError } from '@/lib/action-result';
import { ExtractionError } from '@/integrations/ai/invoice-extractor';
import { buildFromRequest, buildSchema, publishDraft, publishDraftSchema, undoLastChange } from '@/modules/apps/builder';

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

/** `revision` is the version on the screen: Undo takes back that change and no other. */
export async function undoChange(workflowId: string, revision: string) {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const data = await undoLastChange(ctx, workflowId, { seen: z.string().parse(revision) });
    revalidatePath('/w', 'layout');
    return { ok: true as const, data };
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
