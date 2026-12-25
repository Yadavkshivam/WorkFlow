import 'server-only';
import { logger } from '@/lib/logger';

export type EmailMessage = { to: string; subject: string; text: string; replyTo?: string };

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

// Used for reminders to the lead owner and for scheduled follow-ups to leads
// (approved drafts only; see modules/leads/scheduled-send.ts).
// Returns false when email is not configured.
export async function sendEmail(message: EmailMessage) {
  if (!emailConfigured()) {
    logger.info('Email not configured; skipped', { subject: message.subject });
    return false;
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [message.to], subject: message.subject, text: message.text, ...(message.replyTo ? { reply_to: message.replyTo } : {}) }),
  });
  if (!res.ok) throw new Error(`Email provider error ${res.status}`);
  return true;
}
