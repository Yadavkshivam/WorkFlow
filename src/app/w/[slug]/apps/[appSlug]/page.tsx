import { notFound } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { hasRole } from "@/lib/auth/roles";
import { getAppBySlug, listAppRuns } from "@/modules/apps/service";
import { AppRunner } from "@/components/apps/AppRunner";

export const dynamic = "force-dynamic";

// A published workflow, used as a page: generated form, result and history.
export default async function AppPage({ params }: { params: Promise<{ slug: string; appSlug: string }> }) {
  noStore();
  const { appSlug } = await params;
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;

  const app = await getAppBySlug(workspace.id, appSlug);
  if (!app) notFound();

  const runs = await listAppRuns(workspace.id, app.id);

  return (
    <AppRunner
      app={{
        id: app.id,
        name: app.name,
        description: app.description,
        icon: app.icon,
        layout: app.layout,
        version: app.version,
        workflowId: app.workflowId,
      }}
      fields={app.fields}
      createHref={`/w/${workspace.slug}/create?workflow=${app.workflowId}`}
      initialRuns={runs}
      canRun={hasRole(role, "OPERATOR")}
      canEdit={hasRole(role, "OPERATOR")}
      canAdmin={hasRole(role, "ADMIN")}
    />
  );
}
