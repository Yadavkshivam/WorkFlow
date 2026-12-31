import Link from "next/link";
import { db } from "@/lib/db";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { hasRole } from "@/lib/auth/roles";
import { EmptyState, PageHeader } from "@/components/workspace/ComingSoon";
import { StatusChip } from "@/components/invoices/StatusChip";
import { ImportPurchaseOrdersCsv, NewPurchaseOrderForm } from "@/components/purchases/PurchaseOrderForms";
import { PO_CSV_COLUMNS } from "@/modules/purchases/csv";
import { formatDate } from "@/modules/invoices/normalize";

export const dynamic = "force-dynamic";

export default async function PurchaseOrdersPage() {
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;
  const canEdit = hasRole(role, "OPERATOR");

  const orders = await db.purchaseOrder.findMany({
    where: { workspaceId: workspace.id },
    orderBy: { createdAt: "desc" },
    take: 500,
    include: { _count: { select: { lines: true, invoices: true } } },
  });

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <PageHeader title="Purchase orders" description="Invoices are matched against these by PO number, or by vendor and amount." />
      <div className="px-4 sm:px-8 py-8 max-w-6xl space-y-6">
        {canEdit ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-start gap-3">
              <NewPurchaseOrderForm />
              <ImportPurchaseOrdersCsv />
            </div>
            <p className="text-xs text-zinc-500">
              CSV: one row per PO line, with a header row <span className="break-all font-mono">{PO_CSV_COLUMNS.join(",")}</span>. Rows with the same po_number form one PO; order_date is optional.
            </p>
          </div>
        ) : null}

        {orders.length === 0 ? (
          <EmptyState>No purchase orders yet.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-zinc-500">
                <tr className="border-b border-zinc-800">
                  <th className="py-2 pr-4 font-medium">PO number</th>
                  <th className="py-2 pr-4 font-medium">Vendor</th>
                  <th className="py-2 pr-4 font-medium">Order date</th>
                  <th className="py-2 pr-4 font-medium text-right">Total</th>
                  <th className="py-2 pr-4 font-medium">Lines</th>
                  <th className="py-2 pr-4 font-medium">Invoices</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.id} className="border-b border-zinc-900 text-zinc-300 hover:bg-zinc-900/60">
                    <td className="py-2 pr-4 font-mono text-xs">
                      <Link href={`/w/${workspace.slug}/purchase-orders/${order.id}`} className="text-white hover:underline">{order.poNumber}</Link>
                    </td>
                    <td className="py-2 pr-4">{order.vendorName}</td>
                    <td className="py-2 pr-4">{formatDate(order.orderDate) || "—"}</td>
                    <td className="py-2 pr-4 text-right font-mono text-xs">{order.currency} {order.total.toFixed(2)}</td>
                    <td className="py-2 pr-4">{order._count.lines}</td>
                    <td className="py-2 pr-4">{order._count.invoices}</td>
                    <td className="py-2"><StatusChip status={order.status} /></td>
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
