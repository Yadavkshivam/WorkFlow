import { redirect } from 'next/navigation';
import { getActiveWorkspace } from '@/lib/auth/workspace';

export const dynamic = 'force-dynamic';

// A link that works without knowing the workspace, for the Chrome extension.
export default async function CreateRedirect() {
  const { workspace } = await getActiveWorkspace();
  redirect(`/w/${workspace.slug}/create`);
}
