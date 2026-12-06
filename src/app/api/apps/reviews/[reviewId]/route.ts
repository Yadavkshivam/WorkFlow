import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { decideReview } from '@/modules/apps/reviews';

export const runtime = 'nodejs';

// Approves or rejects a paused human review step; the run then continues.
export async function POST(req: Request, { params }: { params: Promise<{ reviewId: string }> }) {
  try {
    const { workspace, userId } = await requireWorkspace('OPERATOR');
    const { reviewId } = await params;
    const body = await req.json().catch(() => ({}));
    const result = await decideReview({ workspaceId: workspace.id, userId }, reviewId, body);
    return NextResponse.json(result);
  } catch (error) {
    return errorResponse(error, 'Review decision error:');
  }
}
