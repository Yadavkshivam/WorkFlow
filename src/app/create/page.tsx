import { redirect } from 'next/navigation';
import { pageAccess } from '@/lib/auth/page-access';
import { AccessNotice } from '@/components/workspace/AccessNotice';

export const dynamic = 'force-dynamic';

// A link that works without knowing the workspace, for the Chrome extension.
export default async function CreateRedirect() {
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace } = ctx;
  redirect(`/w/${workspace.slug}/create`);
}
