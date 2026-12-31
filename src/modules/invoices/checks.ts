import { Prisma } from '@prisma/client';
import { descriptionKey, documentNumberKey } from './normalize';

type Decimal = Prisma.Decimal;
const D = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value);

export type Severity = 'error' | 'warning';

// Stored on Invoice.exceptions. "error" blocks approval (Day 4); "warning" is advisory.
export type InvoiceException = {
  code: string;
  severity: Severity;
  message: string;
  field?: string;
  line?: number; // 1-based, as shown to the user
};

export type CheckLine = {
  position: number;
  description: string;
  quantity: Decimal | null;
  unitPrice: Decimal | null;
  amount: Decimal | null;
};

export type CheckInvoice = {
  id: string;
  vendorName: string | null;
  vendorKey: string | null;
  invoiceNumber: string | null;
  invoiceNumberKey: string | null;
  poNumber: string | null;
  invoiceDate: Date | null;
  dueDate: Date | null;
  currency: string | null;
  subtotal: Decimal | null;
  taxTotal: Decimal | null;
  total: Decimal | null;
  lines: CheckLine[];
};

export type CheckPurchaseOrder = {
  id: string;
  poNumber: string;
  poNumberKey: string;
  vendorName: string;
  vendorKey: string;
  currency: string;
  total: Decimal;
  status: 'OPEN' | 'CLOSED';
  lines: CheckLine[];
  // Net amount of the other approved or exported invoices billed to this PO.
  billed?: Decimal;
};

// Totals must agree to the cent.
export const AMOUNT_TOLERANCE = D('0.01');
// PO comparisons allow 2% or 1.00 in the invoice currency, whichever is smaller.
export const PO_PERCENT_TOLERANCE = D('0.02');
export const PO_ABSOLUTE_TOLERANCE = D('1.00');
export const DUPLICATE_DATE_WINDOW_DAYS = 7;

const money = (value: Decimal) => value.toFixed(2);
const qty = (value: Decimal) => value.toDecimalPlaces(4).toString();
const signed = (value: Decimal, format: (v: Decimal) => string) => (value.isNegative() ? `-${format(value.abs())}` : `+${format(value)}`);
const lineLabel = (line: CheckLine) => `Line ${line.position + 1} "${line.description.slice(0, 40)}"`;

export function poTolerance(base: Decimal) {
  return Prisma.Decimal.min(base.abs().mul(PO_PERCENT_TOLERANCE), PO_ABSOLUTE_TOLERANCE);
}

// ── Field and arithmetic validation (deterministic, never the AI) ─────────
export function validateInvoice(invoice: CheckInvoice): InvoiceException[] {
  const exceptions: InvoiceException[] = [];

  const required: Array<[keyof CheckInvoice, string]> = [
    ['vendorName', 'Vendor'],
    ['invoiceNumber', 'Invoice number'],
    ['invoiceDate', 'Invoice date'],
    ['currency', 'Currency'],
    ['total', 'Total'],
  ];
  for (const [field, label] of required) {
    if (invoice[field] === null || invoice[field] === '') {
      exceptions.push({ code: 'MISSING_FIELD', severity: 'error', field, message: `${label} is missing.` });
    }
  }

  if (invoice.invoiceDate && invoice.dueDate && invoice.dueDate < invoice.invoiceDate) {
    exceptions.push({ code: 'DUE_BEFORE_INVOICE_DATE', severity: 'error', field: 'dueDate', message: 'Due date is before the invoice date.' });
  }

  if (invoice.total?.isNegative()) {
    exceptions.push({ code: 'NEGATIVE_TOTAL', severity: 'warning', field: 'total', message: 'Total is negative; this may be a credit note.' });
  }

  for (const line of invoice.lines) {
    if (line.quantity && line.unitPrice && line.amount) {
      const expected = line.quantity.mul(line.unitPrice);
      const diff = line.amount.sub(expected);
      if (diff.abs().gt(AMOUNT_TOLERANCE)) {
        exceptions.push({
          code: 'LINE_AMOUNT_MISMATCH',
          severity: 'warning',
          line: line.position + 1,
          message: `${lineLabel(line)}: ${qty(line.quantity)} x ${money(line.unitPrice)} = ${money(expected)}, but the line shows ${money(line.amount)} (${signed(diff, money)}).`,
        });
      }
    }
  }

  const lineAmounts = invoice.lines.map((line) => line.amount).filter((amount): amount is Decimal => amount !== null);
  const lineSum = lineAmounts.reduce((sum, amount) => sum.add(amount), D(0));
  const allLinesHaveAmounts = invoice.lines.length > 0 && lineAmounts.length === invoice.lines.length;

  if (allLinesHaveAmounts && invoice.subtotal) {
    const diff = invoice.subtotal.sub(lineSum);
    if (diff.abs().gt(AMOUNT_TOLERANCE)) {
      exceptions.push({
        code: 'LINES_DONT_ADD_UP',
        severity: 'error',
        field: 'subtotal',
        message: `Line items add up to ${money(lineSum)}, but the subtotal is ${money(invoice.subtotal)} (${signed(diff, money)}).`,
      });
    }
  }

  if (invoice.subtotal && invoice.total) {
    const expectedTotal = invoice.subtotal.add(invoice.taxTotal ?? D(0));
    const diff = invoice.total.sub(expectedTotal);
    if (diff.abs().gt(AMOUNT_TOLERANCE)) {
      exceptions.push({
        code: 'TOTAL_MISMATCH',
        severity: 'error',
        field: 'total',
        message: `Subtotal ${money(invoice.subtotal)} + tax ${money(invoice.taxTotal ?? D(0))} = ${money(expectedTotal)}, but the total is ${money(invoice.total)} (${signed(diff, money)}).`,
      });
    }
  }

  return exceptions;
}

// ── Duplicate candidates ──────────────────────────────────────────────────
export type DuplicateCandidate = {
  id: string;
  vendorKey: string | null;
  invoiceNumberKey: string | null;
  total: Decimal | null;
  invoiceDate: Date | null;
};

export type DuplicateMatch = { candidateId: string; reason: 'SAME_NUMBER' | 'SAME_AMOUNT_DATE' };

export function findDuplicateCandidates(invoice: CheckInvoice, others: DuplicateCandidate[]): DuplicateMatch[] {
  if (!invoice.vendorKey) return [];
  const matches: DuplicateMatch[] = [];
  const windowMs = DUPLICATE_DATE_WINDOW_DAYS * 24 * 60 * 60 * 1000;

  for (const other of others) {
    if (other.id === invoice.id || other.vendorKey !== invoice.vendorKey) continue;

    if (invoice.invoiceNumberKey && other.invoiceNumberKey === invoice.invoiceNumberKey) {
      matches.push({ candidateId: other.id, reason: 'SAME_NUMBER' });
      continue;
    }

    if (
      invoice.total && other.total && invoice.total.eq(other.total) &&
      invoice.invoiceDate && other.invoiceDate &&
      Math.abs(invoice.invoiceDate.getTime() - other.invoiceDate.getTime()) <= windowMs
    ) {
      matches.push({ candidateId: other.id, reason: 'SAME_AMOUNT_DATE' });
    }
  }

  return matches;
}

// ── Purchase order matching (2-way: invoice vs PO) ────────────────────────
export type LineMatch = {
  invoiceLine: CheckLine;
  poLine: CheckLine | null;
  quantityDiff: Decimal | null; // invoice - PO
  unitPriceDiff: Decimal | null; // invoice - PO
};

export type PurchaseOrderMatch = {
  purchaseOrderId: string | null;
  matchedBy: 'po_number' | 'vendor_and_amount' | null;
  lines: LineMatch[];
  exceptions: InvoiceException[];
};

function tokens(text: string) {
  return new Set(descriptionKey(text).split(' ').filter((word) => word.length > 1));
}

function similarity(a: string, b: string) {
  const left = tokens(a);
  const right = tokens(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / new Set([...left, ...right]).size;
}

export function matchLines(invoiceLines: CheckLine[], poLines: CheckLine[]): LineMatch[] {
  const unused = new Set(poLines);

  return invoiceLines.map((invoiceLine) => {
    let poLine =
      [...unused].find((candidate) => descriptionKey(candidate.description) === descriptionKey(invoiceLine.description)) ?? null;

    if (!poLine) {
      let best: { line: CheckLine; score: number } | null = null;
      for (const candidate of unused) {
        const score = similarity(invoiceLine.description, candidate.description);
        if (score >= 0.5 && (!best || score > best.score)) best = { line: candidate, score };
      }
      poLine = best?.line ?? null;
    }

    if (poLine) unused.delete(poLine);

    return {
      invoiceLine,
      poLine,
      quantityDiff: poLine && invoiceLine.quantity ? invoiceLine.quantity.sub(poLine.quantity ?? D(0)) : null,
      unitPriceDiff: poLine && invoiceLine.unitPrice && poLine.unitPrice ? invoiceLine.unitPrice.sub(poLine.unitPrice) : null,
    };
  });
}

export function matchPurchaseOrder(invoice: CheckInvoice, purchaseOrders: CheckPurchaseOrder[]): PurchaseOrderMatch {
  const none: PurchaseOrderMatch = { purchaseOrderId: null, matchedBy: null, lines: [], exceptions: [] };
  let po: CheckPurchaseOrder | undefined;
  let matchedBy: PurchaseOrderMatch['matchedBy'] = null;

  // POs hold net (pre-tax) amounts, so compare the invoice subtotal when there is one.
  const invoiceNet = invoice.subtotal ?? invoice.total;
  const poKey = documentNumberKey(invoice.poNumber);
  if (poKey) {
    po = purchaseOrders.find((candidate) => candidate.poNumberKey === poKey);
    if (!po) {
      return {
        ...none,
        exceptions: [{ code: 'PO_NOT_FOUND', severity: 'error', field: 'poNumber', message: `The invoice references PO ${invoice.poNumber}, which is not in this workspace.` }],
      };
    }
    matchedBy = 'po_number';
  } else if (invoice.vendorKey && invoiceNet) {
    const vendorPos = purchaseOrders.filter((candidate) => candidate.vendorKey === invoice.vendorKey && candidate.status === 'OPEN');
    const byAmount = vendorPos.filter(
      (candidate) => candidate.currency === invoice.currency && candidate.total.sub(invoiceNet).abs().lte(poTolerance(candidate.total))
    );
    if (byAmount.length === 1) {
      po = byAmount[0];
      matchedBy = 'vendor_and_amount';
    } else if (byAmount.length > 1) {
      return { ...none, exceptions: [{ code: 'PO_AMBIGUOUS', severity: 'warning', field: 'poNumber', message: `${byAmount.length} open POs from this vendor match the total. Enter the PO number to pick one.` }] };
    } else if (vendorPos.length > 0) {
      return { ...none, exceptions: [{ code: 'PO_NO_MATCH', severity: 'warning', field: 'poNumber', message: 'This vendor has open POs, but none matches the invoice total. Enter the PO number to compare.' }] };
    }
  }

  if (!po) return none;

  const exceptions: InvoiceException[] = [];

  if (po.status === 'CLOSED') {
    exceptions.push({ code: 'PO_CLOSED', severity: 'warning', field: 'poNumber', message: `PO ${po.poNumber} is closed.` });
  }
  if (invoice.vendorKey && po.vendorKey !== invoice.vendorKey) {
    exceptions.push({ code: 'PO_VENDOR_MISMATCH', severity: 'error', field: 'vendorName', message: `PO ${po.poNumber} is for ${po.vendorName}, but the invoice is from ${invoice.vendorName}.` });
  }
  if (invoice.currency && po.currency !== invoice.currency) {
    exceptions.push({ code: 'PO_CURRENCY_MISMATCH', severity: 'error', field: 'currency', message: `PO ${po.poNumber} is in ${po.currency}, but the invoice is in ${invoice.currency}.` });
  }

  if (invoiceNet) {
    // Several invoices can bill one PO; together they must stay within it.
    const billed = po.billed ?? D(0);
    const diff = invoiceNet.add(billed).sub(po.total);
    if (diff.gt(poTolerance(po.total))) {
      const label = invoice.subtotal ? 'subtotal' : 'total';
      exceptions.push({
        code: 'PO_AMOUNT_EXCEEDED',
        severity: 'error',
        field: label,
        message: billed.gt(0)
          ? `Invoice ${label} ${money(invoiceNet)} plus ${money(billed)} already approved against PO ${po.poNumber} is over its total ${money(po.total)} by ${money(diff)}.`
          : `Invoice ${label} ${money(invoiceNet)} is over PO ${po.poNumber} total ${money(po.total)} by ${money(diff)}.`,
      });
    }
  }

  const lines = matchLines(invoice.lines, po.lines);
  for (const match of lines) {
    const { invoiceLine, poLine } = match;
    if (!poLine) {
      exceptions.push({ code: 'LINE_NOT_ON_PO', severity: 'warning', line: invoiceLine.position + 1, message: `${lineLabel(invoiceLine)} does not match any line on PO ${po.poNumber}.` });
      continue;
    }

    if (match.quantityDiff && match.quantityDiff.gt(0)) {
      exceptions.push({
        code: 'QUANTITY_OVER_PO',
        severity: 'error',
        line: invoiceLine.position + 1,
        message: `${lineLabel(invoiceLine)}: invoiced ${qty(invoiceLine.quantity!)}, ordered ${qty(poLine.quantity!)} (${signed(match.quantityDiff, qty)}).`,
      });
    }

    if (match.unitPriceDiff && match.unitPriceDiff.abs().gt(poTolerance(poLine.unitPrice!))) {
      const lineImpact = invoiceLine.quantity ? match.unitPriceDiff.mul(invoiceLine.quantity) : null;
      exceptions.push({
        code: 'PRICE_MISMATCH',
        severity: 'error',
        line: invoiceLine.position + 1,
        message: `${lineLabel(invoiceLine)}: unit price ${money(invoiceLine.unitPrice!)} vs PO ${money(poLine.unitPrice!)} (${signed(match.unitPriceDiff, money)} per unit${lineImpact ? `, ${signed(lineImpact, money)} on this line` : ''}).`,
      });
    }
  }

  return { purchaseOrderId: po.id, matchedBy, lines, exceptions };
}

export function errorCount(exceptions: InvoiceException[]) {
  return exceptions.filter((exception) => exception.severity === 'error').length;
}
