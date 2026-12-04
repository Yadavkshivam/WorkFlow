import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/auth/workspace";
import { EmptyState, PageHeader } from "@/components/workspace/ComingSoon";

export const dynamic = "force-dynamic";

export default async function ActivityPage() {
  const { workspace } = await requireWorkspace("VIEWER");

  const entries = await db.auditLog.findMany({
    where: { workspaceId: workspace.id },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  return (
    <div className="min-h-screen bg-zinc-950 text-white">
      <PageHeader title="Activity" description="Sensitive actions in this workspace, newest first." />
      <div className="px-8 py-8 max-w-5xl">
        {entries.length === 0 ? (
          <EmptyState>No activity yet. Deletes, approvals, exports and member changes appear here.</EmptyState>
        ) : (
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
        )}
      </div>
    </div>
  );
}
