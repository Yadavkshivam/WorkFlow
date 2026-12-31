import { toInvoiceFields, type InvoiceExtraction } from './extraction-schema';

// Expected values for one labelled sample (dates ISO, amounts as decimals).
export type InvoiceLabel = {
  isInvoice: boolean;
  vendorName?: string | null;
  invoiceNumber?: string | null;
  poNumber?: string | null;
  invoiceDate?: string | null;
  dueDate?: string | null;
  currency?: string | null;
  subtotal?: string | null;
  taxTotal?: string | null;
  total?: string | null;
  lineCount?: number;
};

export const SCORED_FIELDS = ['vendorName', 'invoiceNumber', 'poNumber', 'invoiceDate', 'dueDate', 'currency', 'subtotal', 'taxTotal', 'total', 'lineCount'] as const;
export type ScoredField = (typeof SCORED_FIELDS)[number];

export type SampleScore = { isInvoiceCorrect: boolean; fields: Partial<Record<ScoredField, boolean>> };

const loose = (value: string | null | undefined) => (value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const amount = (value: { toFixed(digits: number): string } | null) => (value ? value.toFixed(2) : null);
const day = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);
const sameAmount = (got: string | null, want: string | null | undefined) => (want == null ? got === null : got !== null && Number(got) === Number(want));

/** Compares one extraction with its label, field by field (normalised like the app stores it). */
export function scoreSample(extraction: InvoiceExtraction, label: InvoiceLabel): SampleScore {
  const isInvoiceCorrect = extraction.is_invoice === label.isInvoice;
  if (!label.isInvoice) return { isInvoiceCorrect, fields: {} };
  const f = toInvoiceFields(extraction);
  return {
    isInvoiceCorrect,
    fields: {
      vendorName: loose(f.vendorName) === loose(label.vendorName),
      invoiceNumber: loose(f.invoiceNumber) === loose(label.invoiceNumber),
      // A missing PO is correct only when the model also returns none.
      poNumber: loose(f.poNumber) === loose(label.poNumber),
      invoiceDate: day(f.invoiceDate) === (label.invoiceDate ?? null),
      dueDate: day(f.dueDate) === (label.dueDate ?? null),
      currency: f.currency === (label.currency ?? null),
      subtotal: sameAmount(amount(f.subtotal), label.subtotal),
      taxTotal: sameAmount(amount(f.taxTotal), label.taxTotal),
      total: sameAmount(amount(f.total), label.total),
      lineCount: f.lines.length === label.lineCount,
    },
  };
}

export type EvalSummary = { samples: number; classification: number; fieldAccuracy: Record<ScoredField, number>; overall: number };

/** Accuracy per field (share of invoice samples correct) and overall. */
export function summarise(scores: SampleScore[]): EvalSummary {
  const fieldAccuracy = {} as Record<ScoredField, number>;
  let correct = 0;
  let total = 0;
  for (const field of SCORED_FIELDS) {
    const graded = scores.map((s) => s.fields[field]).filter((v): v is boolean => v !== undefined);
    const right = graded.filter(Boolean).length;
    fieldAccuracy[field] = graded.length ? right / graded.length : 1;
    correct += right;
    total += graded.length;
  }
  return {
    samples: scores.length,
    classification: scores.length ? scores.filter((s) => s.isInvoiceCorrect).length / scores.length : 1,
    fieldAccuracy,
    overall: total ? correct / total : 1,
  };
}
