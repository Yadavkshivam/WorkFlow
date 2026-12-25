'use server';

import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth/workspace";
import { actionError, type ActionResult } from "@/lib/action-result";
import {
  addLeadNote,
  approveFollowUpDraft,
  closeReminder,
  createManualLead,
  generateFollowUpDraft,
  markDraftSent,
  moveLeadStage,
  rejectFollowUpDraft,
  requalifyLead,
  scheduleReminder,
  updateFollowUpDraft,
  updateLead,
  updateLeadSettings,
} from "@/modules/leads/service";
import { cancelScheduledSend, scheduleDraftSend } from "@/modules/leads/scheduled-send";
import { createLeadSource, rotateWebhookSecret, setLeadSourceActive } from "@/modules/leads/sources";

const refresh = () => revalidatePath('/w', 'layout');

async function run<T>(label: string, minRole: 'OPERATOR' | 'ADMIN', fn: (ctx: Awaited<ReturnType<typeof requireWorkspace>>) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const ctx = await requireWorkspace(minRole);
    const data = await fn(ctx);
    refresh();
    return { ok: true, data };
  } catch (error) {
    return actionError(error, label);
  }
}

export async function createLeadAction(input: unknown) {
  return run('Create lead failed', 'OPERATOR', async (ctx) => {
    const result = await createManualLead(ctx, input);
    return { id: result.lead.id, created: result.created };
  });
}

export async function updateLeadAction(leadId: string, input: unknown) {
  return run('Update lead failed', 'OPERATOR', async (ctx) => {
    await updateLead(ctx, leadId, input);
  });
}

export async function moveLeadStageAction(leadId: string, stage: string) {
  return run('Move lead failed', 'OPERATOR', async (ctx) => {
    await moveLeadStage(ctx, leadId, stage);
  });
}

export async function addLeadNoteAction(leadId: string, text: string) {
  return run('Add note failed', 'OPERATOR', (ctx) => addLeadNote(ctx, leadId, text));
}

export async function requalifyLeadAction(leadId: string) {
  return run('Requalify lead failed', 'OPERATOR', (ctx) => requalifyLead(ctx, leadId));
}

export async function generateDraftAction(leadId: string) {
  return run('Generate draft failed', 'OPERATOR', async (ctx) => {
    const draft = await generateFollowUpDraft(ctx, leadId);
    return { id: draft.id };
  });
}

export async function updateDraftAction(draftId: string, input: unknown) {
  return run('Update draft failed', 'OPERATOR', (ctx) => updateFollowUpDraft(ctx, draftId, input));
}

export async function approveDraftAction(draftId: string, version: number) {
  return run('Approve draft failed', 'OPERATOR', (ctx) => approveFollowUpDraft(ctx, draftId, Number(version)));
}

export async function rejectDraftAction(draftId: string, version: number) {
  return run('Reject draft failed', 'OPERATOR', (ctx) => rejectFollowUpDraft(ctx, draftId, Number(version)));
}

export async function markDraftSentAction(draftId: string) {
  return run('Mark draft sent failed', 'OPERATOR', (ctx) => markDraftSent(ctx, draftId));
}

export async function scheduleReminderAction(leadId: string, input: unknown) {
  return run('Schedule reminder failed', 'OPERATOR', async (ctx) => {
    await scheduleReminder(ctx, leadId, input);
  });
}

export async function closeReminderAction(reminderId: string, outcome: 'DONE' | 'CANCELLED') {
  return run('Close reminder failed', 'OPERATOR', async (ctx) => {
    if (outcome !== 'DONE' && outcome !== 'CANCELLED') throw new Error('Invalid outcome');
    await closeReminder(ctx, reminderId, outcome);
  });
}

export async function updateLeadSettingsAction(input: unknown) {
  return run('Update lead settings failed', 'ADMIN', (ctx) => updateLeadSettings(ctx, input));
}

export async function createLeadSourceAction(input: unknown) {
  return run('Create lead source failed', 'ADMIN', async (ctx) => {
    const { source, secret } = await createLeadSource(ctx, input);
    return { id: source.id, publicId: source.publicId, secret };
  });
}

export async function rotateWebhookSecretAction(sourceId: string) {
  return run('Rotate secret failed', 'ADMIN', async (ctx) => ({ secret: await rotateWebhookSecret(ctx, sourceId) }));
}

export async function setLeadSourceActiveAction(sourceId: string, isActive: boolean) {
  return run('Update lead source failed', 'ADMIN', (ctx) => setLeadSourceActive(ctx, sourceId, Boolean(isActive)));
}

export async function scheduleDraftSendAction(draftId: string, sendAt: string) {
  return run('Schedule send failed', 'OPERATOR', (ctx) => scheduleDraftSend(ctx, draftId, { sendAt }));
}

export async function cancelScheduledSendAction(draftId: string) {
  return run('Cancel scheduled send failed', 'OPERATOR', (ctx) => cancelScheduledSend(ctx, draftId));
}
