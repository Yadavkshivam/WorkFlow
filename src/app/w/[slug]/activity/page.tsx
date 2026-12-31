import { db } from "@/lib/db";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { hasRole } from "@/lib/auth/roles";
import { EmptyState, PageHeader } from "@/components/workspace/ComingSoon";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function ActivityPage() {
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;
  const canExport = hasRole(role, "ADMIN");

  // Background jobs that failed after every retry (dead-letter list).
  const failedJobs = canExport
    ? await db.jobFailure.findMany({
        where: { workspaceId: workspace.id, resolvedAt: null },
        orderBy: { createdAt: "desc" },
        take: 20,
      })
    : [];
  const targetHref = (type: string | null, id: string | null) =>
    !id ? null : type === "invoice" ? `/w/${workspace.slug}/invoices/${id}` : type === "lead" ? `/w/${workspace.slug}/leads/${id}` : null;

  const entries = await db.auditLog.findMany({
    where: { workspaceId: workspace.id },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <PageHeader title="Activity" description="Sensitive actions in this workspace, newest first." />
      <div className="px-4 sm:px-8 py-8 max-w-5xl">
        {canExport && (
          <form method="get" action="/api/audit-log/export" className="mb-6 flex flex-wrap items-end gap-3 text-sm">
            <label className="flex flex-col gap-1 text-zinc-400">
              From (UTC)
              <input type="date" name="from" className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-zinc-200" />
            </label>
            <label className="flex flex-col gap-1 text-zinc-400">
              To (UTC)
              <input type="date" name="to" className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-zinc-200" />
            </label>
            <button type="submit" className="rounded bg-zinc-100 px-3 py-1.5 font-medium text-zinc-900 hover:bg-white">
              Export CSV
            </button>
            <span className="text-xs text-zinc-500">Leave both empty for the full log. The export is itself logged.</span>
          </form>
        )}
        {failedJobs.length > 0 && (
          <section className="mb-8 rounded border border-red-900/60 bg-red-950/20 p-4">
            <h2 className="text-sm font-semibold text-red-300">Failed background jobs ({failedJobs.length})</h2>
            <p className="mt-1 text-xs text-zinc-400">
              These failed after every retry. Open the item and use its Retry button; the entry clears once a retry succeeds.
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              {failedJobs.map((job) => {
                const href = targetHref(job.targetType, job.targetId);
                return (
                  <li key={job.id} className="flex flex-wrap items-baseline gap-x-3 text-zinc-300">
                    <span className="font-mono text-xs text-zinc-500">{job.createdAt.toISOString().replace("T", " ").slice(0, 16)} UTC</span>
                    <span className="font-mono text-xs">{job.job}</span>
                    {href ? <Link href={href} className="underline underline-offset-2">Open {job.targetType}</Link> : null}
                    <span className="text-zinc-400">{job.error}</span>
                    <span className="text-xs text-zinc-500">after {job.attempts} attempt{job.attempts === 1 ? "" : "s"}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {entries.length === 0 ? (
          <EmptyState>No activity yet. Deletes, approvals, exports and member changes appear here.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-zinc-500">
                <tr className="border-b border-zinc-800">
                  <th className="py-2 pr-4 font-medium">When (UTC)</th>
                  <th className="py-2 pr-4 font-medium">Action</th>
                  <th className="py-2 pr-4 font-medium">Target</th>
                  <th className="py-2 font-medium">Actor</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id} className="border-b border-zinc-900 text-zinc-300">
                    <td className="py-2 pr-4 whitespace-nowrap">{entry.createdAt.toISOString().replace("T", " ").slice(0, 16)}</td>
                    <td className="py-2 pr-4 font-mono text-xs">{entry.action}</td>
                    <td className="py-2 pr-4">{entry.targetType}{entry.targetId ? ` · ${entry.targetId}` : ""}</td>
                    <td className="py-2 font-mono text-xs text-zinc-500">{entry.actorId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
