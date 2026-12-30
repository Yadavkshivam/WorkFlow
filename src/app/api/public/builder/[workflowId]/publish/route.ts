import { publishDraft, publishDraftSchema, viewForExtension } from '@/modules/apps/builder';
import { builderPost, done } from '../../handler';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Answers { breaking: [...] } when people already use a form that changes. Send
// acknowledgeBreaking to publish it anyway.
export const POST = async (req: Request, { params }: { params: Promise<{ workflowId: string }> }) => {
  const { workflowId } = await params;
  return builderPost(req, { name: `publish:${workflowId}`, label: 'Publishing from the extension failed' }, async (ctx, body) => {
    const outcome = await publishDraft(ctx, workflowId, publishDraftSchema.parse(body));
    if (outcome.ok) return done({ view: viewForExtension(outcome.view) });
    return 'breaking' in outcome ? done({ breaking: outcome.breaking }) : { status: 422, body: { error: outcome.error } };
  });
};
