import Link from "next/link";
import type { InvoiceStatus, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { hasRole } from "@/lib/auth/roles";
import { EmptyState, PageHeader } from "@/components/workspace/ComingSoon";
import { InvoiceUploader } from "@/components/invoices/InvoiceUploader";
import { AutoRefresh } from "@/components/invoices/AutoRefresh";
import { StatusChip } from "@/components/invoices/StatusChip";
import { ExportButton } from "@/components/invoices/ExportButton";
import { errorCount, type InvoiceException } from "@/modules/invoices/checks";
import { LocalTime } from "@/components/LocalTime";
import { oneParam } from "@/lib/search-params";
import { formatDate } from "@/modules/invoices/normalize";

export const dynamic = "force-dynamic";

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "NEEDS_REVIEW", label: "Needs review" },
  { value: "EXTRACTING", label: "Processing" },
  { value: "FAILED", label: "Failed" },
  { value: "APPROVED", label: "Approved" },
  { value: "EXPORTED", label: "Exported" },
  { value: "REJECTED", label: "Rejected" },
];

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<Partial<Record<"status" | "q" | "exceptions", string | string[]>>>;
}) {
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;
  const asked = await searchParams;
  const status = oneParam(asked.status);
  // A status that does not exist is no filter, like in the row of filters above the list.
  const params = { status: STATUS_FILTERS.some((filter) => filter.value === status) ? status : undefined, q: oneParam(asked.q), exceptions: oneParam(asked.exceptions) };
  const canEdit = hasRole(role, "OPERATOR");

  const where: Prisma.InvoiceWhereInput = { workspaceId: workspace.id };
  if (params.status === "EXTRACTING") where.status = { in: ["UPLOADED", "EXTRACTING"] };
  else if (params.status) where.status = params.status as InvoiceStatus;
  if (params.q) {
    where.OR = [
      { vendorName: { contains: params.q, mode: "insensitive" } },
      { invoiceNumber: { contains: params.q, mode: "insensitive" } },
      { poNumber: { contains: params.q, mode: "insensitive" } },
    ];
  }

  const invoices = await db.invoice.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true, status: true, vendorName: true, invoiceNumber: true, invoiceDate: true,
      total: true, currency: true, exceptions: true, createdAt: true, extractionError: true,
      document: { select: { fileName: true } },
    },
  });

  const rows = invoices
    .map((invoice) => {
      const exceptions = (Array.isArray(invoice.exceptions) ? invoice.exceptions : []) as InvoiceException[];
      return { ...invoice, errors: errorCount(exceptions), warnings: exceptions.length - errorCount(exceptions) };
    })
    .filter((row) => params.exceptions !== "1" || row.errors > 0);

  const approvedCount = await db.invoice.count({ where: { workspaceId: workspace.id, status: "APPROVED" } });
  const processing = invoices.some((invoice) => invoice.status === "UPLOADED" || invoice.status === "EXTRACTING");
  const base = `/w/${workspace.slug}/invoices`;
  const filterHref = (next: Record<string, string>) => {
    const query = new URLSearchParams({ ...(params.q ? { q: params.q } : {}), ...(params.status ? { status: params.status } : {}), ...(params.exceptions ? { exceptions: params.exceptions } : {}), ...next });
    for (const [key, value] of [...query.entries()]) if (!value) query.delete(key);
    const text = query.toString();
    return text ? `${base}?${text}` : base;
  };

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <AutoRefresh active={processing} />
      <PageHeader title="Invoices" description="Upload invoices, review what the AI extracted, and fix exceptions before approval." />
      <div className="px-4 sm:px-8 py-8 max-w-6xl space-y-6">
        {canEdit ? <InvoiceUploader slug={workspace.slug} /> : null}
        {canEdit ? <ExportButton slug={workspace.slug} approvedCount={approvedCount} /> : null}

        <div className="flex flex-wrap items-center gap-2">
          {STATUS_FILTERS.map((filter) => (
            <Link
              key={filter.value}
              href={filterHref({ status: filter.value })}
              className={`px-3 py-1.5 rounded-full text-xs border ${
                (params.status ?? "") === filter.value ? "border-white text-white" : "border-zinc-700 text-zinc-400 hover:text-white"
              }`}
            >
              {filter.label}
            </Link>
          ))}
          <Link
            href={filterHref({ exceptions: params.exceptions === "1" ? "" : "1" })}
            className={`px-3 py-1.5 rounded-full text-xs border ${params.exceptions === "1" ? "border-red-400 text-red-300" : "border-zinc-700 text-zinc-400 hover:text-white"}`}
          >
            Has errors
          </Link>
          <form action={base} className="ml-auto">
            {params.status ? <input type="hidden" name="status" value={params.status} /> : null}
            <input
              name="q"
              defaultValue={params.q ?? ""}
              placeholder="Search vendor, invoice or PO number"
              className="w-72 rounded-md bg-zinc-900 border border-zinc-800 px-3 py-1.5 text-sm text-white placeholder:text-zinc-500"
            />
          </form>
        </div>

        {rows.length === 0 ? (
          <EmptyState>{params.q || params.status || params.exceptions ? "No invoices match these filters." : "No invoices yet. Upload one above to get started."}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-zinc-500">
                <tr className="border-b border-zinc-800">
                  <th className="py-2 pr-4 font-medium">Vendor</th>
                  <th className="py-2 pr-4 font-medium">Invoice #</th>
                  <th className="py-2 pr-4 font-medium">Date</th>
                  <th className="py-2 pr-4 font-medium text-right">Total</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Exceptions</th>
                  <th className="py-2 font-medium">Uploaded</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-zinc-900 text-zinc-300 hover:bg-zinc-900/60">
                    <td className="py-2 pr-4">
                      <Link href={`${base}/${row.id}`} className="text-white hover:underline">
                        {row.vendorName ?? <span className="text-zinc-500">{row.document.fileName}</span>}
                      </Link>
                    </td>
                    <td className="py-2 pr-4 font-mono text-xs">{row.invoiceNumber ?? "—"}</td>
                    <td className="py-2 pr-4 whitespace-nowrap">{formatDate(row.invoiceDate) || "—"}</td>
                    <td className="py-2 pr-4 text-right font-mono text-xs whitespace-nowrap">
                      {row.total ? `${row.currency ?? ""} ${row.total.toFixed(2)}` : "—"}
                    </td>
                    <td className="py-2 pr-4"><StatusChip status={row.status} /></td>
                    <td className="py-2 pr-4 text-xs">
                      {row.status === "FAILED" ? (
                        <span className="text-red-300">{row.extractionError ?? "Extraction failed"}</span>
                      ) : row.errors > 0 ? (
                        <span className="text-red-300">{row.errors} error{row.errors === 1 ? "" : "s"}</span>
                      ) : row.warnings > 0 ? (
                        <span className="text-amber-300">{row.warnings} warning{row.warnings === 1 ? "" : "s"}</span>
                      ) : row.status === "NEEDS_REVIEW" ? (
                        <span className="text-emerald-300">None</span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-2 whitespace-nowrap text-xs text-zinc-500"><LocalTime iso={row.createdAt} style="date" /></td>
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
