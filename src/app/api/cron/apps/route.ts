import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/crypto';
import { processDueSchedules } from '@/modules/apps/triggers';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Starts scheduled app runs that are due. Call every few minutes with
// "Authorization: Bearer $CRON_SECRET" (see .github/workflows/app-schedules.yml).
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const header = req.headers.get('authorization') ?? '';
    if (!safeEqual(header, `Bearer ${secret}`)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  } else if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 503 });
  }
  return NextResponse.json(await processDueSchedules());
}
