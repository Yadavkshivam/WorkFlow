import type { Prisma } from '@prisma/client';

export type ExportInvoice = {
  id: string;
  vendorName: string | null;
  invoiceNumber: string | null;
  poNumber: string | null;
  invoiceDate: Date | null;
  dueDate: Date | null;
  currency: string | null;
  subtotal: Prisma.Decimal | null;
  taxTotal: Prisma.Decimal | null;
  total: Prisma.Decimal | null;
  approvedAt: Date | null;
  approvedById: string | null;
  approvalOverride: boolean;
  lines: {
    position: number;
    description: string;
    quantity: Prisma.Decimal | null;
    unitPrice: Prisma.Decimal | null;
    taxRate: Prisma.Decimal | null;
    amount: Prisma.Decimal | null;
  }[];
};

// Text cells starting with these can run as formulas in Excel/Sheets.
const FORMULA_START = /^[=+\-@\t\r]/;

export function textCell(value: string | null | undefined) {
  if (value === null || value === undefined) return '';
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

// Numbers and dates are written as plain values (never formula-escaped).
const amount = (value: Prisma.Decimal | null) => (value === null ? '' : value.toFixed(2));
const quantity = (value: Prisma.Decimal | null) => (value === null ? '' : value.toString());
const day = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : '');
const timestamp = (value: Date | null) => (value ? value.toISOString() : '');

const HEADER = [
  'invoice_id', 'vendor', 'invoice_number', 'po_number', 'invoice_date', 'due_date',
  'currency', 'subtotal', 'tax_total', 'total', 'approved_at', 'approved_by', 'approval_override',
];

function headerCells(invoice: ExportInvoice) {
  return [
    textCell(invoice.id),
    textCell(invoice.vendorName),
    textCell(invoice.invoiceNumber),
    textCell(invoice.poNumber),
    day(invoice.invoiceDate),
    day(invoice.dueDate),
    textCell(invoice.currency),
    amount(invoice.subtotal),
    amount(invoice.taxTotal),
    amount(invoice.total),
    timestamp(invoice.approvedAt),
    textCell(invoice.approvedById),
    invoice.approvalOverride ? 'yes' : 'no',
  ];
}

/** SUMMARY: one row per invoice. LINES: one row per line item, invoice fields repeated. */
export function buildInvoiceCsv(invoices: ExportInvoice[], format: 'SUMMARY' | 'LINES') {
  const rows: string[][] = [];
  if (format === 'SUMMARY') {
    rows.push(HEADER);
    for (const invoice of invoices) rows.push(headerCells(invoice));
  } else {
    rows.push([...HEADER, 'line_no', 'description', 'quantity', 'unit_price', 'tax_rate', 'line_amount']);
    for (const invoice of invoices) {
      const lines = invoice.lines.length > 0 ? invoice.lines : [null];
      for (const line of lines) {
        rows.push([
          ...headerCells(invoice),
          line ? String(line.position + 1) : '',
          textCell(line?.description),
          quantity(line?.quantity ?? null),
          line?.unitPrice ? line.unitPrice.toFixed(2) : '',
          quantity(line?.taxRate ?? null),
          amount(line?.amount ?? null),
        ]);
      }
    }
  }
  // CRLF per RFC 4180, with a BOM so Excel reads UTF-8 vendor names correctly.
  return `﻿${rows.map((row) => row.join(',')).join('\r\n')}\r\n`;
}
