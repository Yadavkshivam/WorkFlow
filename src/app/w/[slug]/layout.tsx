import { redirect } from "next/navigation";
import { getActiveWorkspace } from "@/lib/auth/workspace";
import { WorkspaceSidebar } from "@/components/workspace/WorkspaceSidebar";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { workspace, role } = await getActiveWorkspace();

  // The URL slug is never trusted for access: the active workspace comes from
  // the verified session, and a mismatched URL is sent to it.
  if (slug !== workspace.slug) {
    redirect(`/w/${workspace.slug}`);
  }

  return (
    <div className="flex h-screen w-full bg-zinc-950">
      <WorkspaceSidebar
        slug={workspace.slug}
        workspaceName={workspace.name}
        role={role}
        organizationsEnabled={process.env.NEXT_PUBLIC_CLERK_ORGANIZATIONS_ENABLED === "true"}
      />
      <main className="flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
