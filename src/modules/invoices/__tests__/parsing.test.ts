/**
 * @jest-environment node
 */
import { countPdfPages, inspectUploadedFile, sniffMimeType } from '../files';
import { documentNumberKey, parseDecimal, parseIsoDate, vendorKey } from '../normalize';
import { toInvoiceFields, type InvoiceExtraction } from '../extraction-schema';
import { parseCsv, parsePurchaseOrderCsv } from '@/modules/purchases/csv';

const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'latin1'));

describe('file inspection', () => {
  it('sniffs the type from content, not the name', () => {
    expect(sniffMimeType(bytes('%PDF-1.7 ...'))).toBe('application/pdf');
    expect(sniffMimeType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(sniffMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMimeType(bytes('<html><script>'))).toBeNull();
  });

  it('counts PDF pages without counting the /Pages tree', () => {
    expect(countPdfPages(bytes('%PDF-1.4 /Type /Pages /Type /Page /Type/Page'))).toBe(2);
  });

  it('rejects empty, oversized, non-invoice and long files', () => {
    expect(inspectUploadedFile(new Uint8Array())).toEqual({ ok: false, reason: 'The file is empty.' });
    expect(inspectUploadedFile(bytes('GIF89a'))).toEqual({ ok: false, reason: 'Only PDF, PNG and JPEG files are accepted.' });
    expect(inspectUploadedFile(bytes(`%PDF-1.4 ${'/Type /Page '.repeat(11)}`))).toEqual({ ok: false, reason: 'PDFs can have at most 10 pages.' });
    expect(inspectUploadedFile(new Uint8Array(10 * 1024 * 1024 + 1))).toEqual({ ok: false, reason: 'The file is larger than 10 MB.' });
    const ok = inspectUploadedFile(bytes('%PDF-1.4 /Type /Page'));
    expect(ok).toEqual(expect.objectContaining({ ok: true, mimeType: 'application/pdf', pages: 1 }));
  });
});

describe('normalization', () => {
  it('normalizes vendor names and document numbers for matching', () => {
    expect(vendorKey('ACME Pvt. Ltd.')).toBe('acme');
    expect(vendorKey('Acme Private Limited')).toBe('acme');
    expect(vendorKey('The Company')).toBe('the company');
    expect(documentNumberKey('inv/0042')).toBe('INV0042');
    expect(documentNumberKey(' ')).toBeNull();
  });

  it('parses money and dates strictly', () => {
    expect(parseDecimal('1,234.50')?.toString()).toBe('1234.5');
    expect(parseDecimal('₹ 99.10')?.toString()).toBe('99.1');
    expect(parseDecimal('12abc')).toBeNull();
    expect(parseIsoDate('2026-02-28')?.toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(parseIsoDate('2026-02-31')).toBeNull();
    expect(parseIsoDate('28/02/2026')).toBeNull();
  });
});

describe('toInvoiceFields', () => {
  const f = (value: string | null, confidence = 0.9) => ({ value, confidence });
  const extraction: InvoiceExtraction = {
    is_invoice: true,
    vendor_name: f(' Acme Pvt Ltd '),
    invoice_number: f('INV-1'),
    po_number: f(null),
    invoice_date: f('2026-10-01'),
    due_date: f('not a date', 0.2),
    currency: f('inr'),
    subtotal: f('1,000.00'),
    tax_total: f('180'),
    total: f('1180.00'),
    line_items: [
      { description: 'Widgets', quantity: '10', unit_price: '100', tax_rate: '18', amount: '1000' },
      { description: '', quantity: null, unit_price: null, tax_rate: null, amount: null },
    ],
  };

  it('turns model strings into typed values and drops what does not parse', () => {
    const fields = toInvoiceFields(extraction);
    expect(fields.vendorName).toBe('Acme Pvt Ltd');
    expect(fields.dueDate).toBeNull();
    expect(fields.currency).toBe('INR');
    expect(fields.subtotal?.toString()).toBe('1000');
    expect(fields.lines).toHaveLength(1);
    expect(fields.confidence.due_date).toBe(0.2);
  });
});

describe('purchase order CSV', () => {
  it('parses quotes, escaped quotes and CRLF', () => {
    expect(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3\n')).toEqual([['a', 'b, c', 'say "hi"'], ['1', '2', '3']]);
  });

  it('groups lines by PO number and reports bad rows by line number', () => {
    const csv = [
      'po_number,vendor,currency,order_date,description,quantity,unit_price',
      'PO-1,Acme,INR,2026-10-01,Widgets,10,100',
      'PO-1,Acme,INR,2026-10-01,Bolts,5,2.5',
      'PO-2,Globex,USD,,Paper,abc,4',
      'PO-1,Other Vendor,INR,,Nuts,1,1',
    ].join('\n');
    const { orders, errors } = parsePurchaseOrderCsv(csv);
    expect(orders).toHaveLength(1);
    expect(orders[0].lines).toHaveLength(2);
    expect(errors).toEqual([
      { line: 4, message: 'quantity must be a positive number' },
      { line: 5, message: 'PO PO-1 has a different vendor or currency than on line 2.' },
    ]);
  });

  it('requires the documented columns', () => {
    expect(parsePurchaseOrderCsv('po,vendor\n1,2').errors[0].message).toContain('Missing column(s)');
  });
});
