import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/crypto';
import { processDueReminders } from '@/modules/leads/reminders';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Fires due follow-up reminders. Call every few minutes from a scheduler
// (Vercel Cron sends "Authorization: Bearer $CRON_SECRET" automatically).
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const header = req.headers.get('authorization') ?? '';
    if (!safeEqual(header, `Bearer ${secret}`)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  } else if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 503 });
  }

  const result = await processDueReminders();
  return NextResponse.json(result);
}
