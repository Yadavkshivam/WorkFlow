import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { decideReview, type ReviewDecisionInput } from '@/modules/apps/reviews';
import { TOO_BIG } from '@/lib/limits';
import { readJsonBody, TOO_LARGE } from '@/lib/request-body';
import { asRecord } from '@/lib/execution/node-data';

export const runtime = 'nodejs';

// Approves or rejects a paused human review step; the run then continues.
export async function POST(req: Request, { params }: { params: Promise<{ reviewId: string }> }) {
  try {
    const { workspace, userId } = await requireWorkspace('OPERATOR');
    const { reviewId } = await params;
    const body = await readJsonBody(req);
    if (body === TOO_LARGE) return NextResponse.json({ error: TOO_BIG }, { status: 413 });
    const result = await decideReview({ workspaceId: workspace.id, userId }, reviewId, asRecord(body) as ReviewDecisionInput);
    return NextResponse.json(result);
  } catch (error) {
    return errorResponse(error, 'Review decision error:');
  }
}
