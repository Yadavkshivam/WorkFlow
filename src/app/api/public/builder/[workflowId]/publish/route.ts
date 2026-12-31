import { publishDraft, publishDraftSchema } from '@/modules/apps/builder';
import { builderPost, done } from '../../handler';

export const runtime = 'nodejs';
export const maxDuration = 60;

// The version on the screen has to be named: what was changed elsewhere since is not published unseen.
const seenAndPublish = publishDraftSchema.required({ revision: true });

// Answers { breaking: [...] } when people already use a form that changes. Send
// acknowledgeBreaking to publish it anyway.
export const POST = async (req: Request, { params }: { params: Promise<{ workflowId: string }> }) => {
  const { workflowId } = await params;
  return builderPost(req, { name: `publish:${workflowId}`, label: 'Publishing from the extension failed' }, async (ctx, body) => {
    const outcome = await publishDraft(ctx, workflowId, seenAndPublish.parse(body));
    if (outcome.ok) return done({ view: outcome.view });
    return 'breaking' in outcome ? done({ breaking: outcome.breaking }) : { status: 422, body: { error: outcome.error } };
  });
};
