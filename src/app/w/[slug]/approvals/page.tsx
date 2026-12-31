import Link from "next/link";
import { db } from "@/lib/db";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { hasRole } from "@/lib/auth/roles";
import { EmptyState, PageHeader } from "@/components/workspace/ComingSoon";
import { QuickApprove } from "@/components/invoices/QuickApprove";
import { errorCount, type InvoiceException } from "@/modules/invoices/checks";
import { formatDate } from "@/modules/invoices/normalize";
import { listPendingReviews } from "@/modules/apps/reviews";
import { WorkflowReviewList } from "@/components/apps/WorkflowReviewList";
import { LocalTime } from "@/components/LocalTime";

export const dynamic = "force-dynamic";

// One inbox for every decision waiting on a person, across modules.
export default async function ApprovalsPage() {
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;
  const canDecide = hasRole(role, "OPERATOR");
  const base = `/w/${workspace.slug}`;

  const [invoices, drafts, workflowReviews] = await Promise.all([
    db.invoice.findMany({
      where: { workspaceId: workspace.id, status: "NEEDS_REVIEW" },
      orderBy: { createdAt: "asc" },
      take: 200,
      select: { id: true, vendorName: true, invoiceNumber: true, invoiceDate: true, total: true, currency: true, exceptions: true, version: true },
    }),
    db.followUpDraft.findMany({
      where: { workspaceId: workspace.id, status: "DRAFT" },
      orderBy: { createdAt: "asc" },
      take: 200,
      include: { lead: { select: { id: true, name: true, company: true } } },
    }),
    listPendingReviews(workspace.id),
  ]);

  const ready = invoices.filter((invoice) => errorCount((invoice.exceptions as unknown as InvoiceException[]) ?? []) === 0);
  const blocked = invoices.length - ready.length;

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <PageHeader title="Approvals" description={`${invoices.length} invoice${invoices.length === 1 ? "" : "s"} and ${drafts.length} follow-up draft${drafts.length === 1 ? "" : "s"} waiting for a decision.`} />
      <div className="px-4 sm:px-8 py-8 max-w-5xl space-y-10">
        {workflowReviews.length > 0 && (
          <section>
            <h2 className="text-lg font-semibold mb-1">Workflow reviews</h2>
            <p className="text-xs text-zinc-500 mb-3">Runs paused at a Human Review step. They continue as soon as you decide.</p>
            <WorkflowReviewList reviews={workflowReviews} base={base} canDecide={canDecide} />
          </section>
        )}
        <section>
          <h2 className="text-lg font-semibold mb-1">Invoices</h2>
          <p className="text-xs text-zinc-500 mb-3">
            {ready.length} ready to approve{blocked ? ` · ${blocked} with open errors (open them to fix or override)` : ""}
          </p>
          {invoices.length === 0 ? (
            <EmptyState>No invoices waiting for review.</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <tbody>
                  {invoices.map((invoice) => {
                    const errors = errorCount((invoice.exceptions as unknown as InvoiceException[]) ?? []);
                    return (
                      <tr key={invoice.id} className="border-b border-zinc-900">
                        <td className="py-2 pr-4">
                          <Link href={`${base}/invoices/${invoice.id}`} className="underline">{invoice.vendorName ?? "Unknown vendor"} {invoice.invoiceNumber ?? ""}</Link>
                        </td>
                        <td className="py-2 pr-4 text-zinc-400">{formatDate(invoice.invoiceDate) || "—"}</td>
                        <td className="py-2 pr-4 text-right font-mono text-xs">{invoice.total ? `${invoice.currency ?? ""} ${invoice.total.toFixed(2)}` : "—"}</td>
                        <td className="py-2 pr-4 text-xs">{errors ? <span className="text-red-300">{errors} error{errors === 1 ? "" : "s"}</span> : <span className="text-emerald-300">No errors</span>}</td>
                        <td className="py-2 text-right">{canDecide && errors === 0 ? <QuickApprove invoiceId={invoice.id} version={invoice.version} /> : null}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section>
          <h2 className="text-lg font-semibold mb-3">Follow-up drafts</h2>
          {drafts.length === 0 ? (
            <EmptyState>No drafts waiting for approval.</EmptyState>
          ) : (
            <ul className="space-y-2 text-sm">
              {drafts.map((draft) => (
                <li key={draft.id} className="flex flex-wrap items-center gap-3 border-b border-zinc-900 pb-2">
                  <Link href={`${base}/leads/${draft.lead.id}`} className="underline">{draft.lead.name}</Link>
                  {draft.lead.company ? <span className="text-zinc-400">{draft.lead.company}</span> : null}
                  <span className="text-zinc-300 truncate max-w-md">“{draft.subject}”</span>
                  <span className="ml-auto text-xs text-zinc-500"><LocalTime iso={draft.createdAt.toISOString()} /></span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-zinc-500">Open a lead to edit, approve or reject its draft.</p>
        </section>
      </div>
    </div>
  );
}
