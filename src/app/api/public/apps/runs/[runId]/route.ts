import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-errors';
import { authenticateApiKey } from '@/modules/apps/api-keys';
import { getAppRun } from '@/modules/apps/service';
import { rateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';

// Status and result of an app run, for API callers (same key).
export async function GET(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  try {
    const auth = await authenticateApiKey(req);
    if (!auth) return NextResponse.json({ error: 'Invalid or missing API key' }, { status: 401 });
    // Generous: clients poll this while a run is going.
    const limit = await rateLimit('app-api-status', auth.limitId, 600, 60);
    if (!limit.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429, headers: { 'Retry-After': String(limit.resetSeconds) } });
    }
    const { runId } = await params;
    const run = await getAppRun(auth.workspaceId, runId, auth.person ? {} : { exposedVia: 'apiEnabled' });
    if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });
    return NextResponse.json(
      {
        runId: run.id,
        status: run.status,
        result: run.result,
        error: run.error,
        waitingFor: run.reviews.map((review) => review.title),
        startedAt: run.startedAt,
        completedAt: run.completedAt,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return errorResponse(error, 'Public app run status error:');
  }
}
