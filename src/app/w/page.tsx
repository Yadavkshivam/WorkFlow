import { redirect } from "next/navigation";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";

export const dynamic = "force-dynamic";

// Entry point after sign-in and after switching workspaces.
export default async function WorkspaceIndexPage() {
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace } = ctx;
  redirect(`/w/${workspace.slug}`);
}
