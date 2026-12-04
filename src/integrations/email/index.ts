import 'server-only';

export type EmailMessage = { to: string; subject: string; text: string };

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

// Internal notifications only (reminders to the lead owner). Nothing in the app
// sends email to leads. Returns false when email is not configured.
export async function sendEmail(message: EmailMessage) {
  if (!emailConfigured()) {
    console.info('Email not configured; skipped', { subject: message.subject });
    return false;
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [message.to], subject: message.subject, text: message.text }),
  });
  if (!res.ok) throw new Error(`Email provider error ${res.status}`);
  return true;
}
