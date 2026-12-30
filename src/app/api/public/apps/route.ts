import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-errors';
import { rateLimit } from '@/lib/rate-limit';
import { authenticateApiKey } from '@/modules/apps/api-keys';
import { listApiApps } from '@/modules/apps/service';

export const runtime = 'nodejs';

// The apps this key can run (with API access turned on or, for a person's
// Chrome connection, all of them), with the fields of each app's form. Authenticate with "Authorization: Bearer nfk_...".
export async function GET(req: Request) {
  try {
    const auth = await authenticateApiKey(req);
    if (!auth) return NextResponse.json({ error: 'Invalid or missing API key' }, { status: 401 });

    const limit = await rateLimit('app-api-list', auth.limitId, 60, 60);
    if (!limit.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429, headers: { 'Retry-After': String(limit.resetSeconds) } });
    }

    return NextResponse.json({ apps: await listApiApps(auth.workspaceId, { forPerson: auth.person !== null }) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error, 'Public app list error:');
  }
}
