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

const DUPLICATE_REASON_LABEL = {
  SAME_NUMBER: 'same vendor and invoice number',
  SAME_AMOUNT_DATE: 'same vendor and total within 7 days',
} as const;

export async function loadCheckInvoice(invoiceId: string, workspaceId: string): Promise<CheckInvoice | null> {
  const invoice = await db.invoice.findFirst({
    where: { id: invoiceId, workspaceId },
    include: { lines: { orderBy: { position: 'asc' } } },
  });
  if (!invoice) return null;
  return { ...invoice, lines: invoice.lines };
}

export async function loadPurchaseOrdersFor(invoice: CheckInvoice, workspaceId: string) {
  const poKey = documentNumberKey(invoice.poNumber);
  const or: Prisma.PurchaseOrderWhereInput[] = [];
  if (poKey) or.push({ poNumberKey: poKey });
  if (invoice.vendorKey) or.push({ vendorKey: invoice.vendorKey });
  if (or.length === 0) return [];

  const purchaseOrders = await db.purchaseOrder.findMany({
    where: { workspaceId, OR: or },
    include: { lines: { orderBy: { position: 'asc' } } },
  });
  if (purchaseOrders.length === 0) return purchaseOrders;

  // What other invoices already billed to these POs (approved or exported).
  const billedInvoices = await db.invoice.findMany({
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
  const invoice = await loadCheckInvoice(invoiceId, workspaceId);
  if (!invoice) return null;

  const exceptions: InvoiceException[] = validateInvoice(invoice);

  // Duplicates: only invoices from the same vendor can match.
  const others = invoice.vendorKey
    ? await db.invoice.findMany({
        where: { workspaceId, vendorKey: invoice.vendorKey, id: { not: invoice.id } },
        select: { id: true, vendorKey: true, invoiceNumberKey: true, total: true, invoiceDate: true },
      })
    : [];
  const matches = findDuplicateCandidates(invoice, others);

  const existingFlags = await db.duplicateFlag.findMany({ where: { invoiceId, workspaceId } });
  const isMatched = (flag: { candidateId: string; reason: string }) =>
    matches.some((match) => match.candidateId === flag.candidateId && match.reason === flag.reason);

  await db.$transaction([
    // Drop open flags that no longer apply; resolved ones keep the reviewer's decision.
    db.duplicateFlag.deleteMany({
      where: { id: { in: existingFlags.filter((flag) => flag.resolution === 'OPEN' && !isMatched(flag)).map((flag) => flag.id) } },
    }),
    db.duplicateFlag.createMany({
      data: matches
        .filter((match) => !existingFlags.some((flag) => flag.candidateId === match.candidateId && flag.reason === match.reason))
        .map((match) => ({ workspaceId, invoiceId, candidateId: match.candidateId, reason: match.reason })),
      skipDuplicates: true,
    }),
  ]);

  const flags = await db.duplicateFlag.findMany({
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

  const poMatch = matchPurchaseOrder(invoice, await loadPurchaseOrdersFor(invoice, workspaceId));
  exceptions.push(...poMatch.exceptions);

  await db.invoice.updateMany({
    where: { id: invoiceId, workspaceId },
    data: { exceptions: exceptions as unknown as Prisma.InputJsonValue, purchaseOrderId: poMatch.purchaseOrderId },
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
