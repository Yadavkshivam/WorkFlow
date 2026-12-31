import { oneParam } from '@/lib/search-params';
import type { Metadata } from 'next';
import { ProblemBuilder } from '@/components/builder/ProblemBuilder';
import { pageAccess } from '@/lib/auth/page-access';
import { AccessNotice } from '@/components/workspace/AccessNotice';
import { hasRole } from '@/lib/auth/roles';
import { NotFoundError } from '@/lib/errors';
import { getBuilderView } from '@/modules/apps/builder';

export const dynamic = 'force-dynamic';
// Designing a workflow is one long AI call made by this page's server action.
export const maxDuration = 120;
export const metadata: Metadata = { title: 'Create' };

export default async function CreatePage({ searchParams }: { searchParams: Promise<{ workflow?: string | string[] }> }) {
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;
  if (!hasRole(role, 'OPERATOR')) {
    return <p className="mx-auto max-w-3xl px-4 sm:px-8 py-10 text-zinc-400">Your role can use published apps but not create them. Ask an Admin for access.</p>;
  }

  const workflow = oneParam((await searchParams).workflow);
  let initial = null;
  if (workflow) {
    try {
      initial = await getBuilderView(workspace.id, workflow);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error; // deleted, or another workspace's: start fresh
    }
  }
  return <ProblemBuilder slug={workspace.slug} canAdmin={hasRole(role, 'ADMIN')} initial={initial} />;
}
