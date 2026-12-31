import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { db } from "@/lib/db";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { LocalTime } from "@/components/LocalTime";
import { listMembers } from "@/lib/members";
import { EmptyState } from "@/components/workspace/ComingSoon";

export const dynamic = "force-dynamic";

export default async function InvoiceExportsPage() {
  const { ctx, problem } = await pageAccess("OPERATOR");
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace } = ctx;
  const exports = await db.invoiceExport.findMany({
    where: { workspaceId: workspace.id },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  const names = new Map((await listMembers(workspace.id)).map((member) => [member.userId, member.name]));

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <div className="border-b border-zinc-800/60 px-4 sm:px-8 py-6 flex items-center gap-4">
        <Link href={`/w/${workspace.slug}/invoices`} className="text-zinc-500 hover:text-white" aria-label="Back to invoices">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Exports</h1>
          <p className="text-xs text-zinc-500 mt-1">CSV files of approved invoices. Every download is recorded in Activity.</p>
        </div>
      </div>
      <div className="px-4 sm:px-8 py-8 max-w-5xl">
        {exports.length === 0 ? (
          <EmptyState>No exports yet. Approve invoices, then use Export on the Invoices page.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-zinc-500">
                <tr className="border-b border-zinc-800">
                  <th className="py-2 pr-4 font-medium">Created</th>
                  <th className="py-2 pr-4 font-medium">Format</th>
                  <th className="py-2 pr-4 font-medium">Invoices</th>
                  <th className="py-2 pr-4 font-medium">By</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {exports.map((item) => (
                  <tr key={item.id} className="border-b border-zinc-900 text-zinc-300">
                    <td className="py-2 pr-4 whitespace-nowrap"><LocalTime iso={item.createdAt} /></td>
                    <td className="py-2 pr-4">{item.format === "SUMMARY" ? "One row per invoice" : "One row per line"}</td>
                    <td className="py-2 pr-4">{item.invoiceCount}</td>
                    <td className="py-2 pr-4 text-xs text-zinc-500">{names.get(item.createdById) ?? item.createdById}</td>
                    <td className="py-2"><a className="underline" href={`/api/invoices/exports/${item.id}`}>Download</a></td>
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
