import { undoLastChange, viewForExtension } from '@/modules/apps/builder';
import { builderPost, done } from '../../handler';

export const runtime = 'nodejs';

export const POST = async (req: Request, { params }: { params: Promise<{ workflowId: string }> }) => {
  const { workflowId } = await params;
  return builderPost(req, { name: `undo:${workflowId}`, label: 'Undo from the extension failed' }, async (ctx, _body, claimId) => done({ view: viewForExtension(await undoLastChange(ctx, workflowId, { requestId: claimId })) }));
};
