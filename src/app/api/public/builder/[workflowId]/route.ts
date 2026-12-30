import { getBuilderView, viewForExtension } from '@/modules/apps/builder';
import { builderGet } from '../handler';

export const runtime = 'nodejs';

// A draft or a published tool, to go on with it.
export const GET = async (req: Request, { params }: { params: Promise<{ workflowId: string }> }) => {
  const { workflowId } = await params;
  return builderGet(req, 'Opening a draft in the extension failed', async (ctx) => ({ view: viewForExtension(await getBuilderView(ctx.workspace.id, workflowId)) }));
};
