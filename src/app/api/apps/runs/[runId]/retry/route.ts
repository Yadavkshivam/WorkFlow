import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { recordAudit } from '@/lib/audit';
import { retryRun } from '@/lib/execution/runner';

export const runtime = 'nodejs';

// Retries a failed run from the step that failed.
export async function POST(_req: Request, { params }: { params: Promise<{ runId: string }> }) {
  try {
    const { workspace, userId } = await requireWorkspace('OPERATOR');
    const { runId } = await params;
    await retryRun(workspace.id, runId);
    await recordAudit({ workspaceId: workspace.id, actorId: userId, action: 'workflow_run.retried', targetType: 'workflow_run', targetId: runId });
    return NextResponse.json({ runId });
  } catch (error) {
    return errorResponse(error, 'Run retry error:');
  }
}
