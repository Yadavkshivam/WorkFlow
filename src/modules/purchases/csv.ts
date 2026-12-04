import { parseCurrency, parseDecimal, parseIsoDate } from '@/modules/invoices/normalize';

// Minimal RFC 4180 parser: quoted fields, escaped quotes, CRLF or LF.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const input = text.replace(/^﻿/, '');

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field === '') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''));
}

export const PO_CSV_COLUMNS = ['po_number', 'vendor', 'currency', 'order_date', 'description', 'quantity', 'unit_price'] as const;
export const PO_CSV_REQUIRED = ['po_number', 'vendor', 'currency', 'description', 'quantity', 'unit_price'] as const;
export const MAX_PO_CSV_ROWS = 2000;

export type PurchaseOrderDraft = {
  poNumber: string;
  vendorName: string;
  currency: string;
  orderDate: string | null;
  lines: { description: string; quantity: string; unitPrice: string }[];
  firstLine: number;
};

export type CsvRowError = { line: number; message: string };

// One CSV row per PO line; rows sharing a po_number form one purchase order.
export function parsePurchaseOrderCsv(text: string): { orders: PurchaseOrderDraft[]; errors: CsvRowError[] } {
  const rows = parseCsv(text);
  if (rows.length === 0) return { orders: [], errors: [{ line: 1, message: 'The file is empty.' }] };

  const header = rows[0].map((cell) => cell.trim().toLowerCase());
  const missing = PO_CSV_REQUIRED.filter((column) => !header.includes(column));
  if (missing.length > 0) {
    return { orders: [], errors: [{ line: 1, message: `Missing column(s): ${missing.join(', ')}. Expected: ${PO_CSV_COLUMNS.join(', ')}.` }] };
  }
  if (rows.length - 1 > MAX_PO_CSV_ROWS) {
    return { orders: [], errors: [{ line: 1, message: `At most ${MAX_PO_CSV_ROWS} rows per import.` }] };
  }

  const col = (cells: string[], name: string) => (cells[header.indexOf(name)] ?? '').trim();
  const orders = new Map<string, PurchaseOrderDraft>();
  const errors: CsvRowError[] = [];

  rows.slice(1).forEach((cells, index) => {
    const line = index + 2;
    const poNumber = col(cells, 'po_number');
    const vendorName = col(cells, 'vendor');
    const currency = parseCurrency(col(cells, 'currency'));
    const orderDateText = header.includes('order_date') ? col(cells, 'order_date') : '';
    const description = col(cells, 'description');
    const quantity = parseDecimal(col(cells, 'quantity'));
    const unitPrice = parseDecimal(col(cells, 'unit_price'));

    const problems: string[] = [];
    if (!poNumber) problems.push('po_number is empty');
    if (!vendorName) problems.push('vendor is empty');
    if (!currency) problems.push('currency must be a 3-letter code');
    if (orderDateText && !parseIsoDate(orderDateText)) problems.push('order_date must be YYYY-MM-DD');
    if (!description) problems.push('description is empty');
    if (!quantity || quantity.lte(0)) problems.push('quantity must be a positive number');
    if (!unitPrice || unitPrice.isNegative()) problems.push('unit_price must be a number');
    if (problems.length > 0) {
      errors.push({ line, message: problems.join('; ') });
      return;
    }

    const existing = orders.get(poNumber);
    if (existing && (existing.vendorName !== vendorName || existing.currency !== currency)) {
      errors.push({ line, message: `PO ${poNumber} has a different vendor or currency than on line ${existing.firstLine}.` });
      return;
    }
    const order = existing ?? { poNumber, vendorName, currency: currency!, orderDate: orderDateText || null, lines: [], firstLine: line };
    order.lines.push({ description, quantity: quantity!.toString(), unitPrice: unitPrice!.toString() });
    orders.set(poNumber, order);
  });

  return { orders: [...orders.values()], errors };
}
