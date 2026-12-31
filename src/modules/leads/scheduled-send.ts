import 'server-only';
import { z } from 'zod';
import { db } from '@/lib/db';
import { ConflictError, InputError, NotFoundError } from '@/lib/errors';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { recordAudit } from '@/lib/audit';
import { getUserContact } from '@/lib/members';
import { emailConfigured, sendEmail } from '@/integrations/email';
import { logger } from '@/lib/logger';
import { cut } from '@/lib/text';

const scheduleSchema = z.object({ sendAt: z.string().datetime({ offset: true }) });

/**
 * Schedules an APPROVED draft to be emailed to the lead at `sendAt`. Nothing is
 * ever sent unless a person approved the draft and then chose a send time.
 */
export async function scheduleDraftSend(ctx: WorkspaceContext, draftId: string, raw: unknown) {
  const { sendAt } = scheduleSchema.parse(raw);
  const when = new Date(sendAt);
  if (when.getTime() < Date.now() - 60_000) throw new InputError('Choose a time in the future.');
  if (!emailConfigured()) throw new InputError('Email sending is not configured (RESEND_API_KEY and EMAIL_FROM).');

  const draft = await db.followUpDraft.findFirst({
    where: { id: draftId, workspaceId: ctx.workspace.id },
    include: { lead: { select: { id: true, email: true } } },
  });
  if (!draft) throw new NotFoundError('Draft not found.');
  if (draft.status !== 'APPROVED') throw new ConflictError('Only an approved draft can be scheduled.');
  if (!draft.lead.email) throw new InputError('This lead has no email address.');
  if (draft.sendStatus === 'SENT' || draft.sendStatus === 'SENDING') throw new ConflictError('This draft was already sent.');

  await db.$transaction(async (tx) => {
    await tx.followUpDraft.update({
      where: { id: draft.id },
      data: { sendStatus: 'SCHEDULED', scheduledSendAt: when, scheduledById: ctx.userId, sendError: null },
    });
    await tx.leadEvent.create({
      data: { workspaceId: ctx.workspace.id, leadId: draft.leadId, type: 'follow_up_scheduled', actorId: ctx.userId, data: { draftId: draft.id, sendAt: when.toISOString() } },
    });
    await recordAudit({ workspaceId: ctx.workspace.id, actorId: ctx.userId, action: 'lead.draft_send_scheduled', targetType: 'FollowUpDraft', targetId: draft.id }, tx);
  });
}

export async function cancelScheduledSend(ctx: WorkspaceContext, draftId: string) {
  const { count } = await db.followUpDraft.updateMany({
    where: { id: draftId, workspaceId: ctx.workspace.id, sendStatus: { in: ['SCHEDULED', 'FAILED'] } },
    data: { sendStatus: 'NONE', scheduledSendAt: null, sendError: null },
  });
  if (count === 0) throw new ConflictError('Nothing to cancel; it may already have been sent.');
}

/**
 * Sends due scheduled drafts. Called by the cron route. Each draft is claimed
 * with a conditional update (SCHEDULED -> SENDING) so overlapping runs never
 * send twice. A failed send is marked FAILED (not retried automatically, since
 * a retry could duplicate an email the provider did accept); the user can
 * reschedule it.
 */
export async function processScheduledSends(now = new Date(), limit = 50) {
  const due = await db.followUpDraft.findMany({
    where: { sendStatus: 'SCHEDULED', scheduledSendAt: { lte: now }, status: 'APPROVED', workspace: { deletedAt: null } },
    orderBy: { scheduledSendAt: 'asc' },
    take: limit,
    include: {
      lead: { select: { id: true, email: true, stage: true } },
      workspace: { select: { name: true, deletedAt: true } },
    },
  });

  let sent = 0;
  let failed = 0;

  for (const draft of due) {
    const claim = await db.followUpDraft.updateMany({
      where: { id: draft.id, sendStatus: 'SCHEDULED' },
      data: { sendStatus: 'SENDING' },
    });
    if (claim.count === 0) continue;

    try {
      if (!draft.lead.email) throw new Error('Lead has no email address.');
      const sender = draft.scheduledById ? await getUserContact(draft.scheduledById) : null;
      await sendEmail({
        to: draft.lead.email,
        subject: draft.subject,
        text: `${draft.body}\n\n--\nSent by ${draft.workspace.name}. If you'd rather not hear from us, just reply and let us know.`,
        replyTo: sender?.email ?? undefined,
      });

      await db.$transaction([
        db.followUpDraft.update({ where: { id: draft.id }, data: { sendStatus: 'SENT', sentAt: now, sendError: null } }),
        db.lead.update({
          where: { id: draft.lead.id },
          data: { lastContactAt: now, ...(draft.lead.stage === 'NEW' ? { stage: 'CONTACTED' } : {}) },
        }),
        db.leadEvent.create({
          data: { workspaceId: draft.workspaceId, leadId: draft.lead.id, type: 'follow_up_sent', actorId: draft.scheduledById, data: { draftId: draft.id, auto: true } },
        }),
      ]);
      sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Send failed';
      logger.error('Scheduled follow-up failed', { draftId: draft.id, error });
      await db.followUpDraft.updateMany({ where: { id: draft.id, sendStatus: 'SENDING' }, data: { sendStatus: 'FAILED', sendError: cut(message, 300) } });
      failed += 1;
    }
  }

  return { due: due.length, sent, failed };
}
