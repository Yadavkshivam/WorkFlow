import 'server-only';
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import {
  findDuplicateCandidates,
  matchPurchaseOrder,
  validateInvoice,
  type CheckInvoice,
  type InvoiceException,
} from './checks';
import { documentNumberKey } from './normalize';
import { asJson } from '@/lib/json';

const DUPLICATE_REASON_LABEL = {
  SAME_NUMBER: 'same vendor and invoice number',
  SAME_AMOUNT_DATE: 'same vendor and total within 7 days',
} as const;

type Client = typeof db | Prisma.TransactionClient;

export async function loadCheckInvoice(invoiceId: string, workspaceId: string, client: Client = db): Promise<CheckInvoice | null> {
  const invoice = await client.invoice.findFirst({
    where: { id: invoiceId, workspaceId },
    include: { lines: { orderBy: { position: 'asc' } } },
  });
  if (!invoice) return null;
  return { ...invoice, lines: invoice.lines };
}

// `lock` (inside a transaction) makes others who lock the same purchase orders
// wait, so what is already billed can't change before this invoice is approved.
export async function loadPurchaseOrdersFor(invoice: CheckInvoice, workspaceId: string, client: Client = db, lock = false) {
  const poKey = documentNumberKey(invoice.poNumber);
  const or: Prisma.PurchaseOrderWhereInput[] = [];
  if (poKey) or.push({ poNumberKey: poKey });
  if (invoice.vendorKey) or.push({ vendorKey: invoice.vendorKey });
  if (or.length === 0) return [];

  if (lock) {
    // NO KEY: a check of another invoice may still point at these orders, which
    // avoids a deadlock. In id order, so two approvals can't wait for each other.
    await client.$queryRaw`
      SELECT "id" FROM "PurchaseOrder"
      WHERE "workspaceId" = ${workspaceId} AND ("poNumberKey" = ${poKey} OR "vendorKey" = ${invoice.vendorKey})
      ORDER BY "id" FOR NO KEY UPDATE`;
  }
  const purchaseOrders = await client.purchaseOrder.findMany({
    where: { workspaceId, OR: or },
    include: { lines: { orderBy: { position: 'asc' } } },
  });
  if (purchaseOrders.length === 0) return purchaseOrders;

  // What other invoices already billed to these POs (approved or exported).
  const billedInvoices = await client.invoice.findMany({
    where: { workspaceId, purchaseOrderId: { in: purchaseOrders.map((po) => po.id) }, status: { in: ['APPROVED', 'EXPORTED'] }, id: { not: invoice.id } },
    select: { purchaseOrderId: true, subtotal: true, total: true },
  });
  return purchaseOrders.map((po) => ({
    ...po,
    billed: billedInvoices
      .filter((billed) => billed.purchaseOrderId === po.id)
      .reduce((sum, billed) => sum.add(billed.subtotal ?? billed.total ?? 0), new Prisma.Decimal(0)),
  }));
}

/**
 * Recomputes validation, duplicate flags and PO matching for one invoice and
 * stores the result on Invoice.exceptions. Safe to call repeatedly.
 */
export async function runInvoiceChecks(invoiceId: string, workspaceId: string) {
  return db.$transaction((tx) => runInvoiceChecksIn(tx, invoiceId, workspaceId));
}

/** The same as part of an approval: the purchase orders stay locked until it is saved. */
export async function runInvoiceChecksIn(tx: Prisma.TransactionClient, invoiceId: string, workspaceId: string, { lock = false } = {}) {
  const invoice = await loadCheckInvoice(invoiceId, workspaceId, tx);
  if (!invoice) return null;

  const exceptions: InvoiceException[] = validateInvoice(invoice);

  // Duplicates: only invoices from the same vendor can match.
  const others = invoice.vendorKey
    ? await tx.invoice.findMany({
        where: { workspaceId, vendorKey: invoice.vendorKey, id: { not: invoice.id } },
        select: { id: true, vendorKey: true, invoiceNumberKey: true, total: true, invoiceDate: true },
      })
    : [];
  const matches = findDuplicateCandidates(invoice, others);

  const existingFlags = await tx.duplicateFlag.findMany({ where: { invoiceId, workspaceId } });
  const isMatched = (flag: { candidateId: string; reason: string }) =>
    matches.some((match) => match.candidateId === flag.candidateId && match.reason === flag.reason);

  // Drop open flags that no longer apply; resolved ones keep the reviewer's decision.
  await tx.duplicateFlag.deleteMany({
    where: { id: { in: existingFlags.filter((flag) => flag.resolution === 'OPEN' && !isMatched(flag)).map((flag) => flag.id) } },
  });
  await tx.duplicateFlag.createMany({
    data: matches
      .filter((match) => !existingFlags.some((flag) => flag.candidateId === match.candidateId && flag.reason === match.reason))
      .map((match) => ({ workspaceId, invoiceId, candidateId: match.candidateId, reason: match.reason })),
    skipDuplicates: true,
  });

  const flags = await tx.duplicateFlag.findMany({
    where: { invoiceId, workspaceId, resolution: { in: ['OPEN', 'CONFIRMED'] } },
    include: { candidate: { select: { invoiceNumber: true } } },
  });
  for (const flag of flags) {
    const ref = flag.candidate.invoiceNumber ?? 'another invoice';
    exceptions.push({
      code: flag.resolution === 'CONFIRMED' ? 'CONFIRMED_DUPLICATE' : 'POSSIBLE_DUPLICATE',
      severity: 'error',
      message:
        flag.resolution === 'CONFIRMED'
          ? `Confirmed duplicate of ${ref}.`
          : `Possible duplicate of ${ref} (${DUPLICATE_REASON_LABEL[flag.reason]}).`,
    });
  }

  const poMatch = matchPurchaseOrder(invoice, await loadPurchaseOrdersFor(invoice, workspaceId, tx, lock));
  exceptions.push(...poMatch.exceptions);

  await tx.invoice.updateMany({
    where: { id: invoiceId, workspaceId },
    data: { exceptions: asJson(exceptions), purchaseOrderId: poMatch.purchaseOrderId },
  });

  return { exceptions, poMatch };
}

// After POs change, re-check invoices still in review that could match them.
export async function recheckOpenInvoices(workspaceId: string, filter: { vendorKeys: string[]; poNumberKeys: string[] }) {
  if (filter.vendorKeys.length === 0 && filter.poNumberKeys.length === 0) return;
  const candidates = await db.invoice.findMany({
    where: {
      workspaceId,
      status: 'NEEDS_REVIEW',
      OR: [{ vendorKey: { in: filter.vendorKeys } }, { poNumber: { not: null } }],
    },
    select: { id: true, vendorKey: true, poNumber: true },
  });
  for (const invoice of candidates) {
    const poKey = documentNumberKey(invoice.poNumber);
    if ((invoice.vendorKey && filter.vendorKeys.includes(invoice.vendorKey)) || (poKey && filter.poNumberKeys.includes(poKey))) {
      await runInvoiceChecks(invoice.id, workspaceId);
    }
  }
}
