import { asRecord } from '@/lib/execution/node-data';
import { rateLimit } from '@/lib/rate-limit';
import { startPracticeRun } from '@/modules/apps/builder';
import { builderPost } from '../../handler';
import { MAX_REQUEST_BYTES } from '@/lib/limits';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Practice run of a draft: nothing is saved and no message is sent.
export const POST = async (req: Request, { params }: { params: Promise<{ workflowId: string }> }) => {
  const { workflowId } = await params;
  return builderPost(req, { name: `try:${workflowId}`, label: 'Practice run from the extension failed', maxBytes: MAX_REQUEST_BYTES }, async (ctx, body, { claimId }) => {
    // Counts together with runs on the website.
    const limit = await rateLimit('app-run', `${ctx.workspace.id}:${ctx.userId}`, 30, 60);
    if (!limit.allowed) return { status: 429, body: { error: 'Too many runs. Wait a minute and try again.' } };
    const outcome = await startPracticeRun(ctx, workflowId, asRecord(body).inputs, claimId);
    return outcome.ok ? { status: 202, body: { runId: outcome.runId } } : { status: 422, body: { error: 'Some fields need attention.', fieldErrors: outcome.fieldErrors } };
  });
};
