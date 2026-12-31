import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { rateLimit } from '@/lib/rate-limit';
import { startPracticeRun } from '@/modules/apps/builder';
import { TOO_BIG } from '@/lib/limits';
import { readJsonBody, TOO_LARGE } from '@/lib/request-body';
import { asRecord } from '@/lib/execution/node-data';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Practice run of a workflow that may not be published yet.
export async function POST(req: Request, { params }: { params: Promise<{ workflowId: string }> }) {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const { workflowId } = await params;
    const limit = await rateLimit('app-run', `${ctx.workspace.id}:${ctx.userId}`, 30, 60);
    if (!limit.allowed) {
      return NextResponse.json({ error: 'Too many runs. Wait a minute and try again.' }, { status: 429, headers: { 'Retry-After': String(limit.resetSeconds) } });
    }
    const body = await readJsonBody(req);
    if (body === TOO_LARGE) return NextResponse.json({ error: TOO_BIG }, { status: 413 });
    const outcome = await startPracticeRun(ctx, workflowId, asRecord(body).inputs);
    if (!outcome.ok) return NextResponse.json({ error: 'Some fields need attention.', fieldErrors: outcome.fieldErrors }, { status: 422 });
    return NextResponse.json({ runId: outcome.runId });
  } catch (error) {
    return errorResponse(error, 'Practice run error:');
  }
}
