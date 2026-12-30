import type { Metadata } from 'next';
import { ProblemBuilder } from '@/components/builder/ProblemBuilder';
import { requireWorkspace } from '@/lib/auth/workspace';
import { hasRole } from '@/lib/auth/roles';
import { NotFoundError } from '@/lib/errors';
import { getBuilderView } from '@/modules/apps/builder';

export const dynamic = 'force-dynamic';
// Designing a workflow is one long AI call made by this page's server action.
export const maxDuration = 120;
export const metadata: Metadata = { title: 'Create' };

export default async function CreatePage({ searchParams }: { searchParams: Promise<{ workflow?: string | string[] }> }) {
  const { workspace, role } = await requireWorkspace('VIEWER');
  if (!hasRole(role, 'OPERATOR')) {
    return <p className="mx-auto max-w-3xl px-8 py-10 text-zinc-400">Your role can use published apps but not create them. Ask an Admin for access.</p>;
  }

  const { workflow } = await searchParams;
  let initial = null;
  if (typeof workflow === 'string') {
    try {
      initial = await getBuilderView(workspace.id, workflow);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error; // deleted, or another workspace's: start fresh
    }
  }
  return <ProblemBuilder key={initial?.workflowId ?? 'new'} slug={workspace.slug} canUseChrome={hasRole(role, 'ADMIN')} initial={initial} />;
}
