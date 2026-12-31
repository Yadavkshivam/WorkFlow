import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { ChevronRight, LayoutGrid } from "lucide-react";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { listSidebarApps } from "@/modules/apps/service";
import { AppIcon } from "@/components/apps/AppIcon";

export const dynamic = "force-dynamic";

export default async function AppsPage() {
  noStore();
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace } = ctx;
  const apps = await listSidebarApps(workspace.id);
  const base = `/w/${workspace.slug}`;

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-8 py-10 text-white">
      <h1 className="text-3xl font-bold tracking-tight">Apps</h1>
      <p className="mt-2 max-w-2xl text-sm text-zinc-400">
        Workflows published as tools for the whole workspace. People fill in a form and get the result; they never need the canvas.
        To add one, describe your problem under <span className="font-medium text-zinc-200">Create</span>, or publish a workflow.
      </p>

      {apps.length === 0 ? (
        <div className="mt-10 rounded-2xl border border-dashed border-zinc-700 py-20 text-center">
          <LayoutGrid className="mx-auto mb-3 h-8 w-8 text-zinc-600" />
          <p className="text-sm text-zinc-400">No apps published yet.</p>
          <Link href={`${base}/create`} className="mt-4 inline-block text-sm font-medium text-purple-400 hover:text-purple-300">
            Create your first one →
          </Link>
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {apps.map((app) => (
            <Link
              key={app.id}
              href={`${base}/apps/${app.slug}`}
              className="group flex flex-col rounded-2xl border border-zinc-800 bg-zinc-900 p-5 transition-colors hover:border-pink-500/50"
            >
              <div className="mb-4 flex h-9 w-9 items-center justify-center rounded-xl border border-pink-500/30 bg-pink-500/15">
                <AppIcon icon={app.icon} className="h-4 w-4 text-pink-300" />
              </div>
              <h2 className="font-semibold text-zinc-100">{app.name}</h2>
              {app.description && <p className="mt-1 line-clamp-2 text-sm text-zinc-500">{app.description}</p>}
              <span className="mt-4 inline-flex items-center gap-1 text-xs text-zinc-500 group-hover:text-pink-300">
                Open <ChevronRight className="h-3 w-3" />
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
