import { buildFromRequest, buildSchema, viewForExtension } from '@/modules/apps/builder';
import { builderPost, done } from './handler';

export const runtime = 'nodejs';
// One long AI call, as on the website's Create page.
export const maxDuration = 120;

// Describe a problem to get a new draft, or what to change in the one given.
export const POST = (req: Request) =>
  builderPost(req, { name: 'describe', label: 'Building from the extension failed' }, async (ctx, body, claimId) => {
    const { summary, view } = await buildFromRequest(ctx, buildSchema.parse(body), claimId);
    return done({ summary, view: viewForExtension(view) });
  });
