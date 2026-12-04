import { z } from 'zod';
import { parseCurrency, parseDecimal, parseIsoDate } from './normalize';

const textField = z.object({
  value: z.string().nullable(),
  confidence: z.number(),
});

// What the model returns. Amounts are strings so no float conversion happens
// before they reach Decimal; validation of the numbers is done in code.
export const invoiceExtractionSchema = z.object({
  is_invoice: z.boolean(),
  vendor_name: textField,
  invoice_number: textField,
  po_number: textField,
  invoice_date: textField,
  due_date: textField,
  currency: textField,
  subtotal: textField,
  tax_total: textField,
  total: textField,
  line_items: z.array(
    z.object({
      description: z.string(),
      quantity: z.string().nullable(),
      unit_price: z.string().nullable(),
      tax_rate: z.string().nullable(),
      amount: z.string().nullable(),
    })
  ),
});

export type InvoiceExtraction = z.infer<typeof invoiceExtractionSchema>;

export const EXTRACTED_FIELDS = [
  'vendor_name', 'invoice_number', 'po_number', 'invoice_date', 'due_date',
  'currency', 'subtotal', 'tax_total', 'total',
] as const;

// Turns model output into typed column values. Anything that does not parse
// becomes null (and then shows up as a missing-field exception), never a guess.
export function toInvoiceFields(extraction: InvoiceExtraction) {
  const clean = (value: string | null) => (value && value.trim() ? value.trim() : null);
  const confidence: Record<string, number> = {};
  for (const field of EXTRACTED_FIELDS) {
    const raw = extraction[field].confidence;
    confidence[field] = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
  }

  return {
    vendorName: clean(extraction.vendor_name.value),
    invoiceNumber: clean(extraction.invoice_number.value),
    poNumber: clean(extraction.po_number.value),
    invoiceDate: parseIsoDate(extraction.invoice_date.value),
    dueDate: parseIsoDate(extraction.due_date.value),
    currency: parseCurrency(extraction.currency.value),
    subtotal: parseDecimal(extraction.subtotal.value),
    taxTotal: parseDecimal(extraction.tax_total.value),
    total: parseDecimal(extraction.total.value),
    confidence,
    lines: extraction.line_items
      .filter((line) => line.description.trim() || line.amount)
      .map((line, position) => ({
        position,
        description: line.description.trim() || `Line ${position + 1}`,
        quantity: parseDecimal(line.quantity),
        unitPrice: parseDecimal(line.unit_price),
        taxRate: parseDecimal(line.tax_rate),
        amount: parseDecimal(line.amount),
      })),
  };
}
