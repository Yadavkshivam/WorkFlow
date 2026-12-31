import 'server-only';
import { z } from 'zod';
import { Prisma, type LeadStage } from '@prisma/client';
import { db } from '@/lib/db';
import { incrementUsage } from '@/lib/usage';
import { ConflictError, InputError, NotFoundError } from '@/lib/errors';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { getUserContact, isWorkspaceMember } from '@/lib/members';
import { getLeadAI, LeadAIError } from '@/integrations/ai/lead-ai';
import { createLead } from './intake';
import { assertWithinQuota } from '@/modules/billing/quota';
import { enqueueLeadQualification } from './qualification';
import { emailKey, LEAD_STAGES, leadInputSchema } from './schemas';
import { cut } from '@/lib/text';

async function getLead(ctx: WorkspaceContext, leadId: string) {
  const lead = await db.lead.findFirst({ where: { id: leadId, workspaceId: ctx.workspace.id } });
  if (!lead) throw new NotFoundError('Lead not found.');
  return lead;
}

async function assertOwner(ctx: WorkspaceContext, ownerId: string | null) {
  if (ownerId && !(await isWorkspaceMember(ctx.workspace.id, ownerId))) {
    throw new InputError('The owner must be a member of this workspace.');
  }
}

// ── Leads ─────────────────────────────────────────────────────────────────
export async function createManualLead(ctx: WorkspaceContext, raw: unknown) {
  const input = leadInputSchema.parse(raw);
  return createLead(ctx.workspace.id, input, { source: 'manual', actorId: ctx.userId, ownerId: ctx.userId });
}

export const leadUpdateSchema = leadInputSchema.extend({ ownerId: z.string().max(100).nullable().optional() });

export async function updateLead(ctx: WorkspaceContext, leadId: string, raw: unknown) {
  const input = leadUpdateSchema.parse(raw);
  const lead = await getLead(ctx, leadId);
  const ownerId = input.ownerId === undefined ? lead.ownerId : input.ownerId;
  await assertOwner(ctx, ownerId);

  const changed: string[] = (['name', 'email', 'company', 'phone', 'message'] as const).filter((key) => lead[key] !== input[key]);
  if (ownerId !== lead.ownerId) changed.push('ownerId');
  if (changed.length === 0) return lead;

  try {
    const [updated] = await db.$transaction([
      db.lead.update({
        where: { id: lead.id },
        data: { ...input, ownerId, emailKey: emailKey(input.email) },
      }),
      db.leadEvent.create({
        data: { workspaceId: ctx.workspace.id, leadId, type: 'updated', actorId: ctx.userId, data: { fields: changed } },
      }),
    ]);
    return updated;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictError('Another lead in this workspace already has this email.');
    }
    throw error;
  }
}

export async function moveLeadStage(ctx: WorkspaceContext, leadId: string, stage: string) {
  if (!(LEAD_STAGES as readonly string[]).includes(stage)) throw new InputError('Unknown stage.');
  const lead = await getLead(ctx, leadId);
  if (lead.stage === stage) return lead;

  const [updated] = await db.$transaction([
    db.lead.update({
      where: { id: lead.id },
      data: { stage: stage as LeadStage, ...(stage === 'CONTACTED' ? { lastContactAt: new Date() } : {}) },
    }),
    db.leadEvent.create({
      data: { workspaceId: ctx.workspace.id, leadId, type: 'stage_changed', actorId: ctx.userId, data: { from: lead.stage, to: stage } },
    }),
  ]);
  return updated;
}

export async function addLeadNote(ctx: WorkspaceContext, leadId: string, text: string) {
  const note = String(text ?? '').trim();
  if (!note) throw new InputError('The note is empty.');
  if (note.length > 5000) throw new InputError('Notes can be at most 5000 characters.');
  await getLead(ctx, leadId);
  await db.leadEvent.create({ data: { workspaceId: ctx.workspace.id, leadId, type: 'note', actorId: ctx.userId, data: { text: note } } });
}

export async function requalifyLead(ctx: WorkspaceContext, leadId: string) {
  await getLead(ctx, leadId);
  await enqueueLeadQualification(leadId, ctx.workspace.id);
}

// ── Follow-up drafts (never sent by the app) ──────────────────────────────
export async function generateFollowUpDraft(ctx: WorkspaceContext, leadId: string) {
  const lead = await db.lead.findFirst({
    where: { id: leadId, workspaceId: ctx.workspace.id },
    include: {
      workspace: { select: { name: true, toneText: true } },
      events: { where: { type: 'note' }, orderBy: { createdAt: 'desc' }, take: 5 },
    },
  });
  if (!lead) throw new NotFoundError('Lead not found.');

  await assertWithinQuota(ctx.workspace.id, 'aiCalls');
  const sender = await getUserContact(ctx.userId);
  let draft;
  try {
    draft = await getLeadAI().draftFollowUp({
      lead: { name: lead.name, email: lead.email, company: lead.company, phone: lead.phone, message: lead.message, source: lead.source, stage: lead.stage },
      notes: lead.events.map((event) => String((event.data as { text?: string } | null)?.text ?? '')).filter(Boolean),
      tone: lead.workspace.toneText,
      businessName: lead.workspace.name === 'Personal workspace' ? 'our team' : lead.workspace.name,
      senderName: sender.name,
      qualificationReason: lead.qualificationReason,
    });
  } catch (error) {
    if (error instanceof LeadAIError) throw new InputError(error.message);
    throw error;
  }
  await incrementUsage(ctx.workspace.id, { aiCalls: 1, tokens: draft.tokens });

  return db.$transaction(async (tx) => {
    const created = await tx.followUpDraft.create({
      data: {
        workspaceId: ctx.workspace.id,
        leadId,
        subject: cut(draft.subject, 300),
        body: cut(draft.body, 10_000),
        model: draft.model,
        createdById: ctx.userId,
      },
    });
    await tx.leadEvent.create({
      data: { workspaceId: ctx.workspace.id, leadId, type: 'draft_created', actorId: ctx.userId, data: { draftId: created.id } },
    });
    return created;
  });
}

export const draftEditSchema = z.object({
  version: z.number().int(),
  subject: z.string().trim().min(1).max(300),
  body: z.string().trim().min(1).max(10_000),
});

export async function updateFollowUpDraft(ctx: WorkspaceContext, draftId: string, raw: unknown) {
  const input = draftEditSchema.parse(raw);
  const { count } = await db.followUpDraft.updateMany({
    where: { id: draftId, workspaceId: ctx.workspace.id, status: 'DRAFT', version: input.version },
    data: { subject: input.subject, body: input.body, version: { increment: 1 } },
  });
  if (count === 0) throw new ConflictError('This draft changed or is no longer editable. Reload and try again.');
}

async function decideDraft(ctx: WorkspaceContext, draftId: string, version: number, decision: 'APPROVED' | 'REJECTED') {
  const draft = await db.followUpDraft.findFirst({ where: { id: draftId, workspaceId: ctx.workspace.id } });
  if (!draft) throw new NotFoundError('Draft not found.');

  await db.$transaction(async (tx) => {
    const { count } = await tx.followUpDraft.updateMany({
      where: { id: draftId, workspaceId: ctx.workspace.id, status: 'DRAFT', version },
      data:
        decision === 'APPROVED'
          ? { status: 'APPROVED', approvedById: ctx.userId, approvedAt: new Date(), version: { increment: 1 } }
          : { status: 'REJECTED', rejectedById: ctx.userId, rejectedAt: new Date(), version: { increment: 1 } },
    });
    if (count === 0) throw new ConflictError('This draft changed or was already decided. Reload and try again.');
    await tx.leadEvent.create({
      data: {
        workspaceId: ctx.workspace.id,
        leadId: draft.leadId,
        type: decision === 'APPROVED' ? 'draft_approved' : 'draft_rejected',
        actorId: ctx.userId,
        data: { draftId },
      },
    });
  });
}

export const approveFollowUpDraft = (ctx: WorkspaceContext, draftId: string, version: number) => decideDraft(ctx, draftId, version, 'APPROVED');
export const rejectFollowUpDraft = (ctx: WorkspaceContext, draftId: string, version: number) => decideDraft(ctx, draftId, version, 'REJECTED');

// The user sent an approved draft from their own mail app; record the contact.
export async function markDraftSent(ctx: WorkspaceContext, draftId: string) {
  const draft = await db.followUpDraft.findFirst({ where: { id: draftId, workspaceId: ctx.workspace.id, status: 'APPROVED' } });
  if (!draft) throw new ConflictError('Only an approved draft can be marked as sent.');
  const lead = await getLead(ctx, draft.leadId);

  // A draft scheduled to send must not go out again after it was sent by hand.
  const { count } = await db.followUpDraft.updateMany({
    where: { id: draft.id, sendStatus: { in: ['NONE', 'SCHEDULED', 'FAILED'] } },
    data: { sendStatus: 'SENT', sentAt: new Date(), scheduledSendAt: null, sendError: null },
  });
  if (count === 0) throw new ConflictError('This draft is being sent or was already sent.');

  await db.$transaction([
    db.lead.update({
      where: { id: lead.id },
      data: { lastContactAt: new Date(), ...(lead.stage === 'NEW' ? { stage: 'CONTACTED' } : {}) },
    }),
    db.leadEvent.create({
      data: {
        workspaceId: ctx.workspace.id,
        leadId: lead.id,
        type: 'follow_up_sent',
        actorId: ctx.userId,
        data: { draftId, ...(lead.stage === 'NEW' ? { stageFrom: 'NEW', stageTo: 'CONTACTED' } : {}) },
      },
    }),
  ]);
}

// ── Reminders ─────────────────────────────────────────────────────────────
export const reminderInputSchema = z.object({
  dueAt: z.string().datetime({ offset: true }),
  note: z.string().trim().max(500).optional().nullable(),
  ownerId: z.string().max(100).optional().nullable(),
});

async function refreshNextFollowUp(workspaceId: string, leadId: string) {
  const next = await db.reminder.findFirst({
    where: { workspaceId, leadId, status: 'SCHEDULED' },
    orderBy: { dueAt: 'asc' },
    select: { dueAt: true },
  });
  await db.lead.updateMany({ where: { id: leadId, workspaceId }, data: { nextFollowUpAt: next?.dueAt ?? null } });
}

export async function scheduleReminder(ctx: WorkspaceContext, leadId: string, raw: unknown) {
  const input = reminderInputSchema.parse(raw);
  await getLead(ctx, leadId);
  const dueAt = new Date(input.dueAt);
  const now = Date.now();
  if (dueAt.getTime() < now - 60_000) throw new InputError('Pick a time in the future.');
  if (dueAt.getTime() > now + 366 * 24 * 60 * 60 * 1000) throw new InputError('Reminders can be at most a year ahead.');
  const ownerId = input.ownerId || ctx.userId;
  await assertOwner(ctx, ownerId);

  const reminder = await db.$transaction(async (tx) => {
    const created = await tx.reminder.create({
      data: { workspaceId: ctx.workspace.id, leadId, ownerId, dueAt, note: input.note || null, createdById: ctx.userId },
    });
    await tx.leadEvent.create({
      data: { workspaceId: ctx.workspace.id, leadId, type: 'reminder_scheduled', actorId: ctx.userId, data: { reminderId: created.id, dueAt: dueAt.toISOString(), ownerId } },
    });
    return created;
  });
  await refreshNextFollowUp(ctx.workspace.id, leadId);
  return reminder;
}

export async function closeReminder(ctx: WorkspaceContext, reminderId: string, outcome: 'DONE' | 'CANCELLED') {
  const reminder = await db.reminder.findFirst({ where: { id: reminderId, workspaceId: ctx.workspace.id } });
  if (!reminder) throw new NotFoundError('Reminder not found.');

  // Cancelling only applies before it fires; marking done works before or after.
  const allowed = outcome === 'CANCELLED' ? ['SCHEDULED'] : ['SCHEDULED', 'SENT'];
  const { count } = await db.reminder.updateMany({
    where: { id: reminderId, workspaceId: ctx.workspace.id, status: { in: allowed as ('SCHEDULED' | 'SENT')[] } },
    data: { status: outcome },
  });
  if (count === 0) throw new ConflictError(outcome === 'CANCELLED' ? 'This reminder already fired or was closed.' : 'This reminder is already closed.');

  await db.leadEvent.create({
    data: {
      workspaceId: ctx.workspace.id,
      leadId: reminder.leadId,
      type: outcome === 'DONE' ? 'reminder_done' : 'reminder_cancelled',
      actorId: ctx.userId,
      data: { reminderId },
    },
  });
  await refreshNextFollowUp(ctx.workspace.id, reminder.leadId);
}

// ── Workspace lead settings ───────────────────────────────────────────────
export const leadSettingsSchema = z.object({
  icpText: z.string().max(4000).nullable(),
  toneText: z.string().max(1000).nullable(),
});

export async function updateLeadSettings(ctx: WorkspaceContext, raw: unknown) {
  const input = leadSettingsSchema.parse(raw);
  await db.workspace.update({
    where: { id: ctx.workspace.id },
    data: { icpText: input.icpText?.trim() || null, toneText: input.toneText?.trim() || null },
  });
}
