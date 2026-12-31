/**
 * @jest-environment node
 */
import { scoreSample, summarise, type InvoiceLabel } from '../eval-score';
import type { InvoiceExtraction } from '../extraction-schema';

const field = (value: string | null) => ({ value, confidence: 0.9 });
const extraction = (overrides: Partial<InvoiceExtraction> = {}): InvoiceExtraction => ({
  is_invoice: true,
  vendor_name: field('Northwind Office Supply Co'),
  invoice_number: field('NW 10482'),
  po_number: field(null),
  invoice_date: field('2026-03-03'),
  due_date: field('2026-04-02'),
  currency: field('usd'),
  subtotal: field('$505.00'),
  tax_total: field('50.5'),
  total: field('555.50'),
  line_items: [{ description: 'Paper', quantity: '10', unit_price: '24', tax_rate: null, amount: '240' }],
  ...overrides,
});
const label: InvoiceLabel = {
  isInvoice: true, vendorName: 'Northwind Office Supply Co.', invoiceNumber: 'NW-10482', poNumber: null,
  invoiceDate: '2026-03-03', dueDate: '2026-04-02', currency: 'USD', subtotal: '505.00', taxTotal: '50.50', total: '555.50', lineCount: 1,
};

describe('scoreSample', () => {
  it('ignores punctuation and case in text and compares amounts numerically', () => {
    const score = scoreSample(extraction(), label);
    expect(score.isInvoiceCorrect).toBe(true);
    expect(Object.values(score.fields).every(Boolean)).toBe(true);
  });

  it('marks wrong and invented values as wrong', () => {
    const score = scoreSample(extraction({ total: field('555.05'), po_number: field('PO-1'), invoice_date: field('03/03/2026') }), label);
    expect(score.fields).toMatchObject({ total: false, poNumber: false, invoiceDate: false, vendorName: true });
  });

  it('only grades classification for non-invoices', () => {
    expect(scoreSample(extraction({ is_invoice: true }), { isInvoice: false })).toEqual({ isInvoiceCorrect: false, fields: {} });
  });
});

describe('summarise', () => {
  it('computes per-field and overall accuracy over invoice samples only', () => {
    const good = scoreSample(extraction(), label);
    const bad = scoreSample(extraction({ total: field(null) }), label);
    const other = scoreSample(extraction({ is_invoice: false }), { isInvoice: false });
    const summary = summarise([good, bad, other]);
    expect(summary.samples).toBe(3);
    expect(summary.classification).toBe(1);
    expect(summary.fieldAccuracy.total).toBe(0.5);
    expect(summary.fieldAccuracy.vendorName).toBe(1);
    expect(summary.overall).toBeCloseTo(19 / 20);
  });
});
