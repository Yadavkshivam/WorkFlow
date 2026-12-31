/**
 * @jest-environment node
 */
import { Prisma } from '@prisma/client';
import {
  findDuplicateCandidates,
  matchPurchaseOrder,
  validateInvoice,
  type CheckInvoice,
  type CheckLine,
  type CheckPurchaseOrder,
} from '../checks';

const D = (value: string) => new Prisma.Decimal(value);
const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

function line(position: number, description: string, quantity: string, unitPrice: string, amount?: string): CheckLine {
  return { position, description, quantity: D(quantity), unitPrice: D(unitPrice), amount: D(amount ?? D(quantity).mul(unitPrice).toFixed(2)) };
}

function invoice(overrides: Partial<CheckInvoice> = {}): CheckInvoice {
  return {
    id: 'inv-1',
    vendorName: 'Acme Pvt Ltd',
    vendorKey: 'acme',
    invoiceNumber: 'INV-001',
    invoiceNumberKey: 'INV001',
    poNumber: null,
    invoiceDate: date('2026-10-01'),
    dueDate: date('2026-10-31'),
    currency: 'INR',
    subtotal: D('1000.00'),
    taxTotal: D('180.00'),
    total: D('1180.00'),
    lines: [line(0, 'Widgets', '10', '100')],
    ...overrides,
  };
}

function po(overrides: Partial<CheckPurchaseOrder> = {}): CheckPurchaseOrder {
  return {
    id: 'po-1',
    poNumber: 'PO-100',
    poNumberKey: 'PO100',
    vendorName: 'ACME Pvt. Ltd.',
    vendorKey: 'acme',
    currency: 'INR',
    total: D('1000.00'),
    status: 'OPEN',
    lines: [line(0, 'Widgets', '10', '100')],
    ...overrides,
  };
}

const codes = (list: { code: string }[]) => list.map((item) => item.code);

describe('validateInvoice', () => {
  it('passes a consistent invoice', () => {
    expect(validateInvoice(invoice())).toEqual([]);
  });

  it('flags missing required fields', () => {
    const result = validateInvoice(invoice({ vendorName: null, invoiceNumber: null, total: null, currency: null, invoiceDate: null }));
    expect(result.filter((e) => e.code === 'MISSING_FIELD').map((e) => e.field)).toEqual(['vendorName', 'invoiceNumber', 'invoiceDate', 'currency', 'total']);
  });

  it('checks subtotal + tax = total to the cent', () => {
    expect(codes(validateInvoice(invoice({ total: D('1180.01') })))).toEqual([]);
    const result = validateInvoice(invoice({ total: D('1190.00') }));
    expect(result).toEqual([
      expect.objectContaining({ code: 'TOTAL_MISMATCH', severity: 'error', message: expect.stringContaining('(+10.00)') }),
    ]);
  });

  it('checks that lines add up to the subtotal and each line is qty x price', () => {
    const result = validateInvoice(
      invoice({ lines: [line(0, 'Widgets', '10', '100', '1000.00'), line(1, 'Bolts', '2', '25', '60.00')], subtotal: D('1000.00') })
    );
    expect(codes(result)).toEqual(['LINE_AMOUNT_MISMATCH', 'LINES_DONT_ADD_UP']);
    expect(result[0].line).toBe(2);
    expect(result[1].message).toContain('add up to 1060.00');
  });

  it('flags a due date before the invoice date', () => {
    expect(codes(validateInvoice(invoice({ dueDate: date('2026-09-01') })))).toEqual(['DUE_BEFORE_INVOICE_DATE']);
  });
});

describe('findDuplicateCandidates', () => {
  const other = { id: 'inv-0', vendorKey: 'acme', invoiceNumberKey: 'INV001', total: D('500.00'), invoiceDate: date('2026-01-01') };

  it('matches the same vendor and invoice number regardless of formatting', () => {
    expect(findDuplicateCandidates(invoice(), [other])).toEqual([{ candidateId: 'inv-0', reason: 'SAME_NUMBER' }]);
  });

  it('matches the same vendor and total within 7 days', () => {
    const near = { ...other, invoiceNumberKey: 'X9', total: D('1180.00'), invoiceDate: date('2026-10-06') };
    const far = { ...near, id: 'inv-2', invoiceDate: date('2026-10-20') };
    expect(findDuplicateCandidates(invoice(), [near, far])).toEqual([{ candidateId: 'inv-0', reason: 'SAME_AMOUNT_DATE' }]);
  });

  it('ignores other vendors and the invoice itself', () => {
    expect(findDuplicateCandidates(invoice(), [{ ...other, vendorKey: 'globex' }, { ...other, id: 'inv-1' }])).toEqual([]);
  });
});

describe('matchPurchaseOrder', () => {
  it('matches by PO number and reports exact quantity and price differences', () => {
    const result = matchPurchaseOrder(
      invoice({ poNumber: 'po 100', subtotal: D('1260.00'), taxTotal: D('0'), total: D('1260.00'), lines: [line(0, 'Widgets', '12', '105')] }),
      [po()]
    );
    expect(result.purchaseOrderId).toBe('po-1');
    expect(result.matchedBy).toBe('po_number');
    expect(codes(result.exceptions)).toEqual(['PO_AMOUNT_EXCEEDED', 'QUANTITY_OVER_PO', 'PRICE_MISMATCH']);
    expect(result.exceptions[1].message).toContain('invoiced 12, ordered 10 (+2)');
    expect(result.exceptions[2].message).toContain('unit price 105.00 vs PO 100.00 (+5.00 per unit, +60.00 on this line)');
  });

  it('allows price differences within 2% or 1.00, whichever is smaller', () => {
    const within = matchPurchaseOrder(invoice({ poNumber: 'PO-100', lines: [line(0, 'Widgets', '10', '100.99')], subtotal: D('1009.90'), total: D('1191.68') }), [po()]);
    expect(codes(within.exceptions)).not.toContain('PRICE_MISMATCH');
    const over = matchPurchaseOrder(invoice({ poNumber: 'PO-100', lines: [line(0, 'Widgets', '10', '101.01')], subtotal: D('1010.10'), total: D('1191.92') }), [po()]);
    expect(codes(over.exceptions)).toContain('PRICE_MISMATCH');
  });

  it('counts invoices already approved against the PO', () => {
    const first = matchPurchaseOrder(invoice({ poNumber: 'PO-100', subtotal: D('900'), total: D('1062') }), [po({ total: D('1000') })]);
    expect(codes(first.exceptions)).not.toContain('PO_AMOUNT_EXCEEDED');
    const second = matchPurchaseOrder(invoice({ poNumber: 'PO-100', subtotal: D('900'), total: D('1062') }), [po({ total: D('1000'), billed: D('900') })]);
    expect(second.exceptions.find((e) => e.code === 'PO_AMOUNT_EXCEEDED')?.message).toContain('plus 900.00 already approved');
  });

  it('reports a PO number that does not exist', () => {
    const result = matchPurchaseOrder(invoice({ poNumber: 'PO-999' }), [po()]);
    expect(result.purchaseOrderId).toBeNull();
    expect(codes(result.exceptions)).toEqual(['PO_NOT_FOUND']);
  });

  it('falls back to vendor and amount when no PO number is printed', () => {
    expect(matchPurchaseOrder(invoice(), [po()]).matchedBy).toBe('vendor_and_amount');
    expect(codes(matchPurchaseOrder(invoice(), [po({ total: D('5000.00') })]).exceptions)).toEqual(['PO_NO_MATCH']);
    expect(codes(matchPurchaseOrder(invoice(), [po(), po({ id: 'po-2', poNumberKey: 'PO101' })]).exceptions)).toEqual(['PO_AMBIGUOUS']);
    expect(matchPurchaseOrder(invoice(), []).exceptions).toEqual([]);
  });

  it('flags vendor and currency mismatches and lines missing from the PO', () => {
    const result = matchPurchaseOrder(
      invoice({ poNumber: 'PO-100', vendorName: 'Globex', vendorKey: 'globex', currency: 'USD', lines: [line(0, 'Widgets', '10', '100'), line(1, 'Consulting hours', '1', '0')] }),
      [po()]
    );
    expect(codes(result.exceptions)).toEqual(['PO_VENDOR_MISMATCH', 'PO_CURRENCY_MISMATCH', 'LINE_NOT_ON_PO']);
  });

  it('pairs lines by similar description, not position', () => {
    const result = matchPurchaseOrder(
      invoice({ poNumber: 'PO-100', lines: [line(0, 'Steel bolts M8', '5', '2'), line(1, 'widgets (blue)', '10', '100')] }),
      [po({ lines: [line(0, 'Widgets blue', '10', '100'), line(1, 'Bolts steel M8', '5', '2')] })]
    );
    expect(result.lines.map((match) => match.poLine?.description)).toEqual(['Bolts steel M8', 'Widgets blue']);
  });
});
