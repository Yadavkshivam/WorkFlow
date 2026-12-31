import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { db } from "@/lib/db";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { hasRole } from "@/lib/auth/roles";
import { StatusChip } from "@/components/invoices/StatusChip";
import { PurchaseOrderStatusButton } from "@/components/purchases/PurchaseOrderForms";
import { formatDate } from "@/modules/invoices/normalize";

export const dynamic = "force-dynamic";

export default async function PurchaseOrderPage({ params }: { params: Promise<{ slug: string; poId: string }> }) {
  const { poId } = await params;
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;

  const po = await db.purchaseOrder.findFirst({
    where: { id: poId, workspaceId: workspace.id },
    include: {
      lines: { orderBy: { position: "asc" } },
      invoices: { orderBy: { createdAt: "desc" }, select: { id: true, invoiceNumber: true, vendorName: true, total: true, currency: true, status: true } },
    },
  });
  if (!po) notFound();

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <div className="border-b border-zinc-800/60 px-4 sm:px-8 py-6 flex flex-wrap items-center gap-4">
        <Link href={`/w/${workspace.slug}/purchase-orders`} className="text-zinc-500 hover:text-white" aria-label="Back to purchase orders">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">PO <span className="font-mono">{po.poNumber}</span></h1>
          <p className="text-xs text-zinc-500 mt-1">{po.vendorName} · {po.currency} {po.total.toFixed(2)} · ordered {formatDate(po.orderDate) || "—"}</p>
        </div>
        <StatusChip status={po.status} />
        {hasRole(role, "OPERATOR") ? <PurchaseOrderStatusButton purchaseOrderId={po.id} status={po.status} /> : null}
      </div>

      <div className="px-4 sm:px-8 py-8 max-w-5xl space-y-8">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-zinc-500">
              <tr className="border-b border-zinc-800">
                <th className="py-2 pr-4 font-medium">#</th>
                <th className="py-2 pr-4 font-medium">Description</th>
                <th className="py-2 pr-4 font-medium text-right">Qty</th>
                <th className="py-2 pr-4 font-medium text-right">Unit price</th>
                <th className="py-2 font-medium text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {po.lines.map((line) => (
                <tr key={line.id} className="border-b border-zinc-900 text-zinc-300">
                  <td className="py-2 pr-4 text-zinc-500">{line.position + 1}</td>
                  <td className="py-2 pr-4">{line.description}</td>
                  <td className="py-2 pr-4 text-right font-mono text-xs">{line.quantity.toString()}</td>
                  <td className="py-2 pr-4 text-right font-mono text-xs">{line.unitPrice.toFixed(2)}</td>
                  <td className="py-2 text-right font-mono text-xs">{line.amount.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <section>
          <h2 className="text-sm font-semibold mb-2">Matched invoices</h2>
          {po.invoices.length === 0 ? (
            <p className="text-sm text-zinc-500">No invoices matched to this PO yet.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {po.invoices.map((invoice) => (
                <li key={invoice.id} className="flex items-center gap-3">
                  <Link href={`/w/${workspace.slug}/invoices/${invoice.id}`} className="underline">{invoice.vendorName ?? "Invoice"} {invoice.invoiceNumber ?? ""}</Link>
                  <span className="text-zinc-500 font-mono text-xs">{invoice.currency} {invoice.total?.toFixed(2) ?? "—"}</span>
                  <StatusChip status={invoice.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
