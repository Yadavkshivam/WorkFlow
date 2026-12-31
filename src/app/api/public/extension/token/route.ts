import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-errors';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { readBodyLimited } from '@/lib/request-body';
import { exchangeCode, exchangeSchema } from '@/modules/apps/chrome';
import { parseJson } from '@/lib/json';

export const runtime = 'nodejs';

const refused = (status: number, error: string, headers?: HeadersInit) => NextResponse.json({ error }, { status, headers });

// Last step of connecting a Chrome extension: swaps the one-time code from
// /connect/chrome, together with the secret only that extension has, for its key.
export async function POST(req: Request) {
  try {
    const limit = await rateLimit('chrome-token', clientIp(req), 30, 60);
    if (!limit.allowed) return refused(429, 'Too many attempts. Wait a minute and try again.', { 'Retry-After': String(limit.resetSeconds) });

    const text = await readBodyLimited(req, 4_000);
    if (text === null) return refused(413, 'Request too large');
    let body: unknown = null;
    try {
      body = parseJson(text);
    } catch {
      // Refused below, like any other body that is not a request.
    }
    const parsed = exchangeSchema.safeParse(body);
    const connection = parsed.success ? await exchangeCode(parsed.data) : null;
    if (!connection) return refused(400, 'This connection request is no longer valid. Press Connect again.');
    return NextResponse.json(connection, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error, 'Connecting a Chrome extension failed');
  }
}
