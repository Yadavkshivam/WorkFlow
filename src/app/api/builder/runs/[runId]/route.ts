import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { getAppRun } from '@/modules/apps/service';

export const runtime = 'nodejs';

export async function GET(_req: Request, { params }: { params: Promise<{ runId: string }> }) {
  try {
    const { workspace } = await requireWorkspace('OPERATOR');
    const { runId } = await params;
    const run = await getAppRun(workspace.id, runId, { practice: true });
    if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });
    return NextResponse.json({ run }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error, 'Practice run status error:');
  }
}
