import { redirect } from "next/navigation";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { WorkspaceShell } from "@/components/workspace/WorkspaceShell";
import { listSidebarApps } from "@/modules/apps/service";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;

  // The URL slug is never trusted for access: the active workspace comes from
  // the verified session, and a mismatched URL is sent to it.
  if (slug !== workspace.slug) {
    redirect(`/w/${workspace.slug}`);
  }

  // Published workflows appear as their own sections under "Apps".
  const apps = await listSidebarApps(workspace.id);

  return (
    <WorkspaceShell
      slug={workspace.slug}
      workspaceName={workspace.name}
      role={role}
      apps={apps.map(({ slug: appSlug, name, icon }) => ({ slug: appSlug, name, icon }))}
      organizationsEnabled={process.env.NEXT_PUBLIC_CLERK_ORGANIZATIONS_ENABLED === "true"}
    >
      {children}
    </WorkspaceShell>
  );
}
