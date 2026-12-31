import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { rateLimit } from '@/lib/rate-limit';
import { listAppRuns, startAppRun } from '@/modules/apps/service';
import { TOO_BIG } from '@/lib/limits';
import { readJsonBody, TOO_LARGE } from '@/lib/request-body';
import { asRecord } from '@/lib/execution/node-data';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Starts a run of a published app with the submitted form values.
export async function POST(req: Request, { params }: { params: Promise<{ appId: string }> }) {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const { appId } = await params;

    const limit = await rateLimit('app-run', `${ctx.workspace.id}:${ctx.userId}`, 30, 60);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: 'Too many runs. Wait a minute and try again.' },
        { status: 429, headers: { 'Retry-After': String(limit.resetSeconds) } }
      );
    }

    const body = await readJsonBody(req);
    if (body === TOO_LARGE) return NextResponse.json({ error: TOO_BIG }, { status: 413 });
    const outcome = await startAppRun(ctx, appId, asRecord(body).inputs);
    if (!outcome.ok) {
      return NextResponse.json({ error: 'Some fields need attention.', fieldErrors: outcome.fieldErrors }, { status: 422 });
    }
    return NextResponse.json({ runId: outcome.runId });
  } catch (error) {
    return errorResponse(error, 'App run error:');
  }
}

// Recent runs of the app, newest first.
export async function GET(_req: Request, { params }: { params: Promise<{ appId: string }> }) {
  try {
    const { workspace } = await requireWorkspace('VIEWER');
    const { appId } = await params;
    return NextResponse.json({ runs: await listAppRuns(workspace.id, appId) });
  } catch (error) {
    return errorResponse(error, 'App runs list error:');
  }
}
