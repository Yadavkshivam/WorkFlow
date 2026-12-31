import { listMembers } from "@/lib/members";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { hasRole } from "@/lib/auth/roles";
import { AutoRefresh } from "@/components/invoices/AutoRefresh";
import { StatusChip } from "@/components/invoices/StatusChip";
import { InvoiceReviewForm, type ReviewValues } from "@/components/invoices/InvoiceReviewForm";
import { DuplicateDecision, ReprocessButton } from "@/components/invoices/InvoiceActions";
import { ApprovalPanel } from "@/components/invoices/ApprovalPanel";
import { matchLines, poTolerance, type InvoiceException } from "@/modules/invoices/checks";
import { formatDate } from "@/modules/invoices/normalize";

export const dynamic = "force-dynamic";

const str = (value: Prisma.Decimal | null) => (value === null ? null : value.toString());

const DUPLICATE_LABEL: Record<string, string> = {
  SAME_NUMBER: "Same vendor and invoice number",
  SAME_AMOUNT_DATE: "Same vendor and total within 7 days",
};

export default async function InvoiceReviewPage({ params }: { params: Promise<{ slug: string; invoiceId: string }> }) {
  const { invoiceId } = await params;
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;

  const invoice = await db.invoice.findFirst({
    where: { id: invoiceId, workspaceId: workspace.id },
    include: {
      document: { select: { fileName: true, mimeType: true, pages: true } },
      lines: { orderBy: { position: "asc" } },
      duplicateFlags: {
        include: { candidate: { select: { id: true, invoiceNumber: true, vendorName: true, total: true, currency: true, invoiceDate: true, status: true } } },
        orderBy: { createdAt: "asc" },
      },
      purchaseOrder: { include: { lines: { orderBy: { position: "asc" } } } },
    },
  });
  if (!invoice) notFound();

  const base = `/w/${workspace.slug}/invoices`;
  const processing = invoice.status === "UPLOADED" || invoice.status === "EXTRACTING";
  const canEdit = hasRole(role, "OPERATOR") && (invoice.status === "NEEDS_REVIEW" || invoice.status === "FAILED");
  const exceptions = (Array.isArray(invoice.exceptions) ? invoice.exceptions : []) as InvoiceException[];
  const errors = exceptions.filter((exception) => exception.severity === "error");
  const warnings = exceptions.filter((exception) => exception.severity === "warning");
  const confidence = (invoice.confidence ?? {}) as Record<string, number>;
  const documentUrl = `/api/invoices/${invoice.id}/document`;

  const initial: ReviewValues = {
    version: invoice.version,
    vendorName: invoice.vendorName,
    invoiceNumber: invoice.invoiceNumber,
    poNumber: invoice.poNumber,
    invoiceDate: formatDate(invoice.invoiceDate) || null,
    dueDate: formatDate(invoice.dueDate) || null,
    currency: invoice.currency,
    subtotal: str(invoice.subtotal),
    taxTotal: str(invoice.taxTotal),
    total: str(invoice.total),
    lines: invoice.lines.map((line) => ({
      description: line.description,
      quantity: str(line.quantity),
      unitPrice: str(line.unitPrice),
      taxRate: str(line.taxRate),
      amount: str(line.amount),
    })),
  };

  const po = invoice.purchaseOrder;
  const lineMatches = po ? matchLines(invoice.lines, po.lines) : [];

  const names = new Map((await listMembers(workspace.id)).map((member) => [member.userId, member.name]));
  const nameOf = (id: string | null) => (id === null ? null : names.get(id) ?? id);

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <AutoRefresh active={processing} />
      <div className="border-b border-zinc-800/60 px-4 sm:px-8 py-6 flex flex-wrap items-center gap-4">
        <Link href={base} className="text-zinc-500 hover:text-white" aria-label="Back to invoices">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight truncate">
            {invoice.vendorName ?? invoice.document.fileName}
            {invoice.invoiceNumber ? <span className="text-zinc-400 font-normal"> · {invoice.invoiceNumber}</span> : null}
          </h1>
          <p className="text-xs text-zinc-500 mt-1">
            {invoice.document.fileName} · {invoice.document.pages ?? 1} page{(invoice.document.pages ?? 1) === 1 ? "" : "s"}
            {invoice.extractionModel ? ` · extracted by ${invoice.extractionModel}` : ""}
          </p>
        </div>
        <StatusChip status={invoice.status} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 px-4 sm:px-8 py-6">
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900 overflow-hidden min-h-[70vh]">
          {invoice.document.mimeType === "application/pdf" ? (
            <iframe src={documentUrl} title="Invoice document" className="w-full h-[80vh] bg-white" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={documentUrl} alt="Invoice document" className="w-full h-auto" />
          )}
        </section>

        <section className="space-y-6">
          {processing ? (
            <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 text-sm text-blue-200">Extracting fields… this page refreshes automatically.</div>
          ) : null}

          {invoice.status === "FAILED" ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200 flex flex-wrap items-center justify-between gap-3">
              <span>{invoice.extractionError ?? "Extraction failed."} You can retry or fill in the fields by hand.</span>
              {hasRole(role, "OPERATOR") ? <ReprocessButton invoiceId={invoice.id} /> : null}
            </div>
          ) : null}

          {!processing ? (
            <div className="rounded-xl border border-zinc-800 p-4">
              <h2 className="text-sm font-semibold mb-3">
                Exceptions{" "}
                <span className="text-zinc-500 font-normal">
                  {errors.length} error{errors.length === 1 ? "" : "s"}, {warnings.length} warning{warnings.length === 1 ? "" : "s"}
                </span>
              </h2>
              {exceptions.length === 0 ? (
                <p className="text-sm text-emerald-400">All checks passed.</p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {[...errors, ...warnings].map((exception, index) => (
                    <li key={index} className={exception.severity === "error" ? "text-red-300" : "text-amber-300"}>
                      <span className="font-mono text-[10px] mr-2 opacity-70">{exception.code}</span>
                      {exception.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          {!processing ? (
            <ApprovalPanel
              invoiceId={invoice.id}
              canOperate={hasRole(role, "OPERATOR")}
              isAdmin={hasRole(role, "ADMIN")}
              state={{
                status: invoice.status,
                version: invoice.version,
                errors: errors.length,
                approvedAt: invoice.approvedAt?.toISOString() ?? null,
                approvedBy: nameOf(invoice.approvedById),
                approvalOverride: invoice.approvalOverride,
                approvalNote: invoice.approvalNote,
                rejectedAt: invoice.rejectedAt?.toISOString() ?? null,
                rejectedBy: nameOf(invoice.rejectedById),
                rejectionReason: invoice.rejectionReason,
                exportedAt: invoice.exportedAt?.toISOString() ?? null,
              }}
            />
          ) : null}

          {invoice.duplicateFlags.length > 0 ? (
            <div className="rounded-xl border border-zinc-800 p-4">
              <h2 className="text-sm font-semibold mb-3">Possible duplicates</h2>
              <ul className="space-y-3 text-sm">
                {invoice.duplicateFlags.map((flag) => (
                  <li key={flag.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <Link href={`${base}/${flag.candidate.id}`} className="underline">
                        {flag.candidate.vendorName ?? "Invoice"} {flag.candidate.invoiceNumber ?? ""}
                      </Link>
                      <span className="text-zinc-500">
                        {" "}· {flag.candidate.currency} {flag.candidate.total?.toFixed(2) ?? "—"} · {formatDate(flag.candidate.invoiceDate) || "no date"} · {DUPLICATE_LABEL[flag.reason]}
                      </span>
                      {flag.resolution !== "OPEN" ? (
                        <span className={flag.resolution === "CONFIRMED" ? "text-red-300" : "text-emerald-300"}>
                          {" "}· {flag.resolution === "CONFIRMED" ? "confirmed duplicate" : "marked not a duplicate"}
                        </span>
                      ) : null}
                    </span>
                    <DuplicateDecision flagId={flag.id} resolution={flag.resolution} canEdit={hasRole(role, "OPERATOR")} canClear={hasRole(role, "ADMIN")} />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {!processing ? (
            <div className="rounded-xl border border-zinc-800 p-4">
              <h2 className="text-sm font-semibold mb-4">Invoice details</h2>
              <InvoiceReviewForm
                invoiceId={invoice.id}
                initial={initial}
                confidence={confidence}
                errorFields={errors.map((exception) => exception.field).filter((field): field is string => Boolean(field))}
                readOnly={!canEdit}
              />
            </div>
          ) : null}

          {po ? (
            <div className="rounded-xl border border-zinc-800 p-4">
              <h2 className="text-sm font-semibold mb-1">
                Purchase order{" "}
                <Link href={`/w/${workspace.slug}/purchase-orders/${po.id}`} className="underline font-mono">{po.poNumber}</Link>
              </h2>
              <p className="text-xs text-zinc-500 mb-3">
                {po.vendorName} · {po.currency} {po.total.toFixed(2)} · tolerance per unit price: 2% or 1.00, whichever is smaller
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-left text-zinc-500">
                    <tr>
                      <th className="pb-1 pr-2 font-medium">Invoice line</th>
                      <th className="pb-1 pr-2 font-medium">PO line</th>
                      <th className="pb-1 pr-2 font-medium text-right">Qty (inv / PO)</th>
                      <th className="pb-1 font-medium text-right">Unit price (inv / PO)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lineMatches.map((match) => {
                      const qtyOver = match.quantityDiff?.gt(0);
                      const priceOff = match.unitPriceDiff && match.poLine?.unitPrice && match.unitPriceDiff.abs().gt(poTolerance(match.poLine.unitPrice));
                      return (
                        <tr key={match.invoiceLine.position} className="border-t border-zinc-900">
                          <td className="py-1.5 pr-2">{match.invoiceLine.position + 1}. {match.invoiceLine.description}</td>
                          <td className={`py-1.5 pr-2 ${match.poLine ? "" : "text-amber-300"}`}>{match.poLine?.description ?? "No matching PO line"}</td>
                          <td className={`py-1.5 pr-2 text-right font-mono ${qtyOver ? "text-red-300" : ""}`}>
                            {match.invoiceLine.quantity?.toString() ?? "—"} / {match.poLine?.quantity?.toString() ?? "—"}
                          </td>
                          <td className={`py-1.5 text-right font-mono ${priceOff ? "text-red-300" : ""}`}>
                            {match.invoiceLine.unitPrice?.toFixed(2) ?? "—"} / {match.poLine?.unitPrice?.toFixed(2) ?? "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
