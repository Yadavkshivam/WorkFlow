/**
 * @jest-environment node
 */
import { Prisma } from '@prisma/client';
import { buildInvoiceCsv, type ExportInvoice } from '@/modules/invoices/export-csv';
import { signWebhook, verifyWebhookSignature } from '@/modules/leads/webhook-signature';
import { leadInputSchema, webhookLeadSchema } from '@/modules/leads/schemas';

const D = (value: string) => new Prisma.Decimal(value);

const invoice = (overrides: Partial<ExportInvoice> = {}): ExportInvoice => ({
  id: 'inv-1',
  vendorName: 'Acme, Pvt "Ltd"',
  invoiceNumber: 'INV-1',
  poNumber: null,
  invoiceDate: new Date('2026-10-01T00:00:00Z'),
  dueDate: null,
  currency: 'INR',
  subtotal: D('1000'),
  taxTotal: D('180'),
  total: D('1180'),
  approvedAt: new Date('2026-10-02T10:00:00Z'),
  approvedById: 'user_1',
  approvalOverride: false,
  lines: [
    { position: 0, description: 'Widgets', quantity: D('10'), unitPrice: D('100'), taxRate: D('18'), amount: D('1000') },
    { position: 1, description: '=HYPERLINK("http://x")', quantity: D('1'), unitPrice: D('0'), taxRate: null, amount: D('0') },
  ],
  ...overrides,
});

describe('invoice CSV export', () => {
  it('writes one row per invoice with quoted text and fixed 2-decimal amounts', () => {
    const csv = buildInvoiceCsv([invoice()], 'SUMMARY');
    const rows = csv.replace(/^﻿/, '').trim().split('\r\n');
    expect(rows).toHaveLength(2);
    expect(rows[0].startsWith('invoice_id,vendor,invoice_number')).toBe(true);
    expect(rows[1]).toBe('inv-1,"Acme, Pvt ""Ltd""",INV-1,,2026-10-01,,INR,1000.00,180.00,1180.00,2026-10-02T10:00:00.000Z,user_1,no');
  });

  it('writes one row per line and neutralises spreadsheet formulas in text', () => {
    const rows = buildInvoiceCsv([invoice()], 'LINES').trim().split('\r\n');
    expect(rows).toHaveLength(3);
    expect(rows[2]).toContain(`"'=HYPERLINK(""http://x"")"`);
    // Negative amounts stay numbers, not escaped text.
    const credit = buildInvoiceCsv([invoice({ total: D('-50'), lines: [] })], 'LINES').trim().split('\r\n')[1];
    expect(credit).toContain(',-50.00,');
  });
});

describe('webhook signatures', () => {
  const secret = 'whsec_test';
  const body = '{"name":"Asha"}';
  const now = 1_800_000_000;

  it('accepts a correct signature within the time window', () => {
    expect(verifyWebhookSignature(secret, body, { signature: signWebhook(secret, now, body), timestamp: String(now) }, now + 10)).toEqual({ ok: true });
  });

  it('rejects tampering, wrong secrets, missing headers and stale timestamps', () => {
    const signature = signWebhook(secret, now, body);
    expect(verifyWebhookSignature(secret, '{"name":"Eve"}', { signature, timestamp: String(now) }, now).ok).toBe(false);
    expect(verifyWebhookSignature('other', body, { signature, timestamp: String(now) }, now).ok).toBe(false);
    expect(verifyWebhookSignature(secret, body, { signature: null, timestamp: String(now) }, now).ok).toBe(false);
    expect(verifyWebhookSignature(secret, body, { signature, timestamp: String(now) }, now + 301)).toEqual({ ok: false, reason: 'Timestamp outside the allowed window.' });
  });
});

describe('lead input', () => {
  it('trims, nulls empty fields and validates email', () => {
    expect(leadInputSchema.parse({ name: ' Asha ', email: '', company: '  ' })).toEqual({ name: 'Asha', email: null, company: null, phone: null, message: null });
    expect(leadInputSchema.safeParse({ name: 'A', email: 'not-an-email' }).success).toBe(false);
    expect(leadInputSchema.safeParse({ name: '' }).success).toBe(false);
    expect(webhookLeadSchema.parse({ name: 'A', external_id: 'crm-1' }).external_id).toBe('crm-1');
  });
});
