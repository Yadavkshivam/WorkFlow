import { z } from 'zod';
import { undoLastChange } from '@/modules/apps/builder';
import { builderPost, done } from '../../handler';

// `revision` is the version on the screen: Undo takes back that change and no other.
const undoSchema = z.object({ revision: z.string().min(1).max(60) });

export const runtime = 'nodejs';

export const POST = async (req: Request, { params }: { params: Promise<{ workflowId: string }> }) => {
  const { workflowId } = await params;
  return builderPost(req, { name: `undo:${workflowId}`, label: 'Undo from the extension failed' }, async (ctx, body, claimId) =>
    done({ view: await undoLastChange(ctx, workflowId, { requestId: claimId, seen: undoSchema.parse(body).revision }) })
  );
};
