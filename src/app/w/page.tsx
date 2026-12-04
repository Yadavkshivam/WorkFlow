import { redirect } from "next/navigation";
import { getActiveWorkspace } from "@/lib/auth/workspace";

export const dynamic = "force-dynamic";

// Entry point after sign-in and after switching workspaces.
export default async function WorkspaceIndexPage() {
  const { workspace } = await getActiveWorkspace();
  redirect(`/w/${workspace.slug}`);
}
