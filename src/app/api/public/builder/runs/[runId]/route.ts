import { NotFoundError } from '@/lib/errors';
import { getAppRun } from '@/modules/apps/service';
import { builderGet } from '../../handler';

export const runtime = 'nodejs';

// Status and result of a practice run.
export const GET = async (req: Request, { params }: { params: Promise<{ runId: string }> }) => {
  const { runId } = await params;
  return builderGet(req, 'Practice run status for the extension failed', async (ctx) => {
    const run = await getAppRun(ctx.workspace.id, runId, { practice: true });
    if (!run) throw new NotFoundError('Run not found');
    return { runId: run.id, status: run.status, result: run.result, error: run.error };
  });
};
