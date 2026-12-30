import 'server-only';
import { db } from '@/lib/db';
import { sendEmail } from '@/integrations/email';
import { fetchUserContact } from '@/lib/members';
import { logger } from '@/lib/logger';

/**
 * Fires due reminders across all workspaces. Called by the cron route. Each
 * reminder is claimed with a conditional update first, so overlapping runs
 * never notify twice. If the email can't be sent (Clerk or the email provider
 * failing), it goes back for the next run; once it was sent it never does.
 */
export async function processDueReminders(now = new Date(), limit = 100) {
  const due = await db.reminder.findMany({
    // Closed workspaces are filtered here, not skipped below: skipped rows would
    // stay first in line and block every other workspace's reminders.
    where: { status: 'SCHEDULED', dueAt: { lte: now }, workspace: { deletedAt: null } },
    orderBy: { dueAt: 'asc' },
    take: limit,
    include: {
      lead: { select: { id: true, name: true, company: true } },
      workspace: { select: { slug: true, name: true, deletedAt: true } },
    },
  });

  let sent = 0;
  let failed = 0;
  const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');

  for (const reminder of due) {
    const claim = await db.reminder.updateMany({
      where: { id: reminder.id, status: 'SCHEDULED' },
      data: { status: 'SENT', sentAt: now },
    });
    if (claim.count === 0) continue;

    let emailed = false;
    try {
      const owner = await fetchUserContact(reminder.ownerId);
      if (owner.email) {
        const link = appUrl ? `${appUrl}/w/${reminder.workspace.slug}/leads/${reminder.lead.id}` : `/w/${reminder.workspace.slug}/leads/${reminder.lead.id}`;
        await sendEmail({
          to: owner.email,
          subject: `Follow up: ${reminder.lead.name}${reminder.lead.company ? ` (${reminder.lead.company})` : ''}`,
          text: `Reminder from ${reminder.workspace.name}: follow up with ${reminder.lead.name}.\n${reminder.note ? `\nNote: ${reminder.note}\n` : ''}\nOpen the lead: ${link}\n`,
        });
        emailed = true;
      }
    } catch (error) {
      logger.error('Reminder notification failed', { reminderId: reminder.id, error });
      await db.reminder.updateMany({ where: { id: reminder.id, status: 'SENT' }, data: { status: 'SCHEDULED', sentAt: null } });
      failed += 1;
      continue;
    }
    sent += 1;
    // The email is out: a failure to log it must not send it again.
    await db.leadEvent
      .create({ data: { workspaceId: reminder.workspaceId, leadId: reminder.leadId, type: 'reminder_sent', data: { reminderId: reminder.id, emailed } } })
      .catch((error) => logger.error('Recording a sent reminder failed', { reminderId: reminder.id, error }));
  }

  return { due: due.length, sent, failed };
}
