import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

// Liveness by default; add ?deep=1 for uptime monitors that should also check
// the database connection.
export async function GET(req: Request) {
  if (new URL(req.url).searchParams.get('deep') !== '1') {
    return NextResponse.json({ ok: true });
  }
  try {
    await db.$queryRaw`SELECT 1`;
    return NextResponse.json({ ok: true, database: 'ok' });
  } catch {
    return NextResponse.json({ ok: false, database: 'unreachable' }, { status: 503 });
  }
}
