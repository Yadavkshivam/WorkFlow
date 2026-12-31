/**
 * @jest-environment node
 *
 * Invoice upload -> extraction -> checks -> review, end to end against a real
 * Postgres and the local storage driver. The AI is replaced by fixtures keyed
 * on a marker inside each test file. Runs only with a localhost TEST_DATABASE_URL:
 *
 *   TEST_DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx jest invoices.integration
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

type MockSession = { userId: string | null; orgId: string | null; orgRole: string | null; orgSlug: string | null };
let mockSession: MockSession = { userId: null, orgId: null, orgRole: null, orgSlug: null };

jest.mock('server-only', () => ({}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn(), unstable_noStore: jest.fn() }));
jest.mock('@trigger.dev/sdk/v3', () => ({ tasks: { trigger: jest.fn() } }));
jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn(async () => mockSession),
  clerkClient: jest.fn(async () => ({ organizations: { getOrganization: async () => ({ name: 'Acme Ltd' }) } })),
}));

// Fixture extraction keyed on "FIXTURE:<name>" inside the uploaded bytes.
const FIXTURES: Record<string, { number: string; po: string | null; lines: [string, string, string][] }> = {
  a: { number: 'INV-001', po: null, lines: [['Widgets', '10', '100']] },
  b: { number: 'inv 001', po: null, lines: [['Widgets', '10', '100']] },
  c: { number: 'INV-300', po: 'PO-100', lines: [['Widgets', '12', '105']] },
};

jest.mock('@/integrations/ai/invoice-extractor', () => {
  const actual = jest.requireActual('@/integrations/ai/invoice-extractor');
  return {
    ...actual,
    getInvoiceExtractor: () => ({
      name: 'fixture',
      async extract({ bytes }: { bytes: Uint8Array }) {
        const name = /FIXTURE:(\w+)/.exec(Buffer.from(bytes).toString('latin1'))?.[1] ?? '';
        const fixture = FIXTURES[name];
        if (!fixture) throw new actual.ExtractionError('This document does not look like an invoice.');
        const f = (value: string | null, confidence = 0.95) => ({ value, confidence });
        const lines = fixture.lines.map(([description, quantity, unit]) => ({
          description, quantity, unit_price: unit, tax_rate: '18', amount: (Number(quantity) * Number(unit)).toFixed(2),
        }));
        const subtotal = lines.reduce((sum, line) => sum + Number(line.amount), 0);
        return {
          model: 'fixture',
          data: {
            is_invoice: true,
            vendor_name: f('Acme Pvt Ltd'),
            invoice_number: f(fixture.number),
            po_number: f(fixture.po),
            invoice_date: f('2026-10-01'),
            due_date: f('2026-10-31', 0.4),
            currency: f('INR'),
            subtotal: f(subtotal.toFixed(2)),
            tax_total: f((subtotal * 0.18).toFixed(2)),
            total: f((subtotal * 1.18).toFixed(2)),
            line_items: lines,
          },
        };
      },
    }),
  };
});

import { db } from '@/lib/db';
import { settleBackgroundJobs } from '@/test-utils/settle';
import { getActiveWorkspace } from '@/lib/auth/workspace';
import { getStorage } from '@/integrations/storage';
import { registerUploadedDocuments, reprocessInvoice, resolveDuplicateFlag } from '@/modules/invoices/service';
import { POST as createSlots } from '@/app/api/invoices/uploads/route';
import { PUT as putLocal } from '@/app/api/invoices/uploads/[documentId]/route';
import { POST as registerDocuments } from '@/app/api/invoices/route';
import { GET as getDocument } from '@/app/api/invoices/[invoiceId]/document/route';
import { resolveDuplicateAction, saveInvoiceReviewAction } from '@/actions/invoices';
import { createPurchaseOrderAction, importPurchaseOrdersAction } from '@/actions/purchaseOrders';
import type { InvoiceException } from '@/modules/invoices/checks';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const isLocalTestDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL);
const describeDb = isLocalTestDb ? describe : describe.skip;

const actAs = (userId: string, org?: { orgId: string; orgRole: string; orgSlug: string }) => {
  mockSession = { userId, orgId: org?.orgId ?? null, orgRole: org?.orgRole ?? null, orgSlug: org?.orgSlug ?? null };
};

const pdf = (fixture: string, salt = '') => Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Page >> endobj\nFIXTURE:${fixture}\n${salt}\n%%EOF`, 'latin1');
const json = (url: string, body: unknown) => new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const params = <T,>(value: T) => ({ params: Promise.resolve(value) });

async function upload(file: Buffer, name = 'invoice.pdf') {
  const slotRes = await createSlots(json('http://localhost/api/invoices/uploads', { files: [{ name, size: file.byteLength, type: 'application/pdf' }] }));
  if (slotRes.status !== 200) return { status: slotRes.status, result: null as any };
  const { slots } = await slotRes.json();
  const documentId = slots[0].documentId as string;
  const putRes = await putLocal(new Request(`http://localhost${slots[0].upload.url}`, { method: 'PUT', body: new Uint8Array(file) }), params({ documentId }));
  expect(putRes.status).toBe(204);
  const regRes = await registerDocuments(json('http://localhost/api/invoices', { documentIds: [documentId] }));
  expect(regRes.status).toBe(202);
  const { results } = await regRes.json();
  return { status: regRes.status, documentId, result: results[0] };
}

async function waitForExtraction(invoiceId: string) {
  for (let i = 0; i < 100; i += 1) {
    const invoice = await db.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { lines: true } });
    if (invoice.status !== 'UPLOADED' && invoice.status !== 'EXTRACTING') return invoice;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('extraction did not finish');
}

const exceptionsOf = async (invoiceId: string) =>
  (await db.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).exceptions as unknown as InvoiceException[];
const codes = (list: InvoiceException[]) => list.map((exception) => exception.code).sort();

describeDb('invoice upload, extraction and review', () => {
  let storageDir: string;
  let invoiceA: string;
  let invoiceB: string;
  let invoiceC: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    delete process.env.TRIGGER_PROJECT_REF;
    delete process.env.R2_ACCOUNT_ID;
    storageDir = mkdtempSync(path.join(tmpdir(), 'nextflow-storage-'));
    process.env.LOCAL_STORAGE_DIR = storageDir;
    await db.$executeRawUnsafe(
      'TRUNCATE "DuplicateFlag", "InvoiceLine", "Invoice", "Document", "PurchaseOrderLine", "PurchaseOrder", "AuditLog", "Usage", "Member", "WorkflowRun", "Workflow", "Workspace" CASCADE'
    );
  });

  afterAll(async () => {
    rmSync(storageDir, { recursive: true, force: true });
    await settleBackgroundJobs();
    await db.$disconnect();
  });

  it('uploads a PDF, extracts it and stores clean fields with no exceptions', async () => {
    actAs('user_alice');
    const { result } = await upload(pdf('a'));
    expect(result.status).toBe('queued');
    invoiceA = result.invoiceId;

    const invoice = await waitForExtraction(invoiceA);
    expect(invoice.status).toBe('NEEDS_REVIEW');
    expect(invoice.vendorKey).toBe('acme');
    expect(invoice.total?.toFixed(2)).toBe('1180.00');
    expect(invoice.lines).toHaveLength(1);
    expect(await exceptionsOf(invoiceA)).toEqual([]);

    const document = await db.document.findFirstOrThrow({ where: { invoice: { id: invoiceA } } });
    expect(document).toEqual(expect.objectContaining({ status: 'UPLOADED', mimeType: 'application/pdf', pages: 1 }));
    expect(document.sha256).toMatch(/^[0-9a-f]{64}$/);

    const ws = (await getActiveWorkspace()).workspace;
    const usage = await db.usage.findFirstOrThrow({ where: { workspaceId: ws.id } });
    expect(usage.invoices).toBe(1);
    expect(usage.aiCalls).toBe(1);
  });

  it('keeps the file and allows a retry when the queue is down', async () => {
    actAs('user_queue_down');
    const { tasks } = jest.requireMock('@trigger.dev/sdk/v3') as { tasks: { trigger: jest.Mock } };
    process.env.TRIGGER_PROJECT_REF = 'proj_test';
    tasks.trigger.mockRejectedValueOnce(new Error('Trigger.dev is down'));
    let result;
    try {
      ({ result } = await upload(pdf('a', 'queue-down')));
    } finally {
      delete process.env.TRIGGER_PROJECT_REF;
    }
    expect(result.status).toBe('queued');
    const failed = await db.invoice.findUniqueOrThrow({ where: { id: result.invoiceId }, include: { document: true } });
    expect(failed.status).toBe('FAILED');
    expect(await getStorage().getObject(failed.document.storageKey)).not.toBeNull();

    await reprocessInvoice(await getActiveWorkspace(), failed.id);
    expect((await waitForExtraction(failed.id)).status).toBe('NEEDS_REVIEW');
  });

  it('keeps the file when the same document is registered twice at once', async () => {
    actAs('user_double_click');
    const file = pdf('a', 'double-click');
    const slotRes = await createSlots(json('http://localhost/api/invoices/uploads', { files: [{ name: 'a.pdf', size: file.byteLength, type: 'application/pdf' }] }));
    const documentId = (await slotRes.json()).slots[0].documentId as string;
    await putLocal(new Request('http://localhost/x', { method: 'PUT', body: new Uint8Array(file) }), params({ documentId }));
    const ctx = await getActiveWorkspace();
    await Promise.all([registerUploadedDocuments(ctx, [documentId]), registerUploadedDocuments(ctx, [documentId])]);

    const document = await db.document.findUniqueOrThrow({ where: { id: documentId }, include: { invoice: true } });
    expect(document.status).toBe('UPLOADED');
    expect(await getStorage().getObject(document.storageKey)).not.toBeNull();
    expect((await waitForExtraction(document.invoice!.id)).status).toBe('NEEDS_REVIEW');
  });

  it('rejects the exact same file uploaded again', async () => {
    actAs('user_alice');
    const { result, documentId } = await upload(pdf('a'));
    expect(result).toEqual(expect.objectContaining({ status: 'duplicate', invoiceId: invoiceA }));
    expect(result.message).toContain('already uploaded as invoice INV-001');
    expect((await db.document.findUniqueOrThrow({ where: { id: documentId } })).status).toBe('REJECTED');
  });

  it('rejects files that are not PDF/PNG/JPEG by content, whatever the declared type', async () => {
    actAs('user_alice');
    const { result } = await upload(Buffer.from('<html>not an invoice</html>'), 'fake.pdf');
    expect(result).toEqual({ documentId: expect.any(String), status: 'rejected', message: 'Only PDF, PNG and JPEG files are accepted.' });
  });

  it('flags a different file with the same vendor and invoice number, and keeps a reviewer decision', async () => {
    actAs('user_alice');
    const { result } = await upload(pdf('b'));
    invoiceB = result.invoiceId;
    await waitForExtraction(invoiceB);

    expect(codes(await exceptionsOf(invoiceB))).toEqual(['POSSIBLE_DUPLICATE']);
    const flag = await db.duplicateFlag.findFirstOrThrow({ where: { invoiceId: invoiceB } });
    expect(flag).toEqual(expect.objectContaining({ candidateId: invoiceA, reason: 'SAME_NUMBER', resolution: 'OPEN' }));

    // An Operator can't clear the flag: that would skip the Admin override on approval.
    const ctx = await getActiveWorkspace();
    await expect(resolveDuplicateFlag({ ...ctx, role: 'OPERATOR' }, flag.id, 'NOT_DUPLICATE')).rejects.toThrow('Only an Owner or Admin can clear a duplicate flag.');

    expect(await resolveDuplicateAction(flag.id, 'NOT_DUPLICATE')).toEqual({ ok: true });
    expect(await exceptionsOf(invoiceB)).toEqual([]);
    expect(await db.auditLog.count({ where: { action: 'invoice.duplicate_resolved', targetId: invoiceB } })).toBe(1);
  });

  it('matches a PO by number and reports the exact quantity and price differences', async () => {
    actAs('user_alice');
    const created = await createPurchaseOrderAction({
      poNumber: 'PO-100', vendorName: 'ACME Pvt. Ltd.', currency: 'INR', orderDate: '2026-09-20',
      lines: [{ description: 'Widgets', quantity: '10', unitPrice: '100' }],
    });
    expect(created.ok).toBe(true);

    const { result } = await upload(pdf('c'));
    invoiceC = result.invoiceId;
    const invoice = await waitForExtraction(invoiceC);
    expect(invoice.purchaseOrderId).toBe(created.ok ? created.data?.id : null);

    const exceptions = await exceptionsOf(invoiceC);
    expect(codes(exceptions)).toEqual(['PO_AMOUNT_EXCEEDED', 'PRICE_MISMATCH', 'QUANTITY_OVER_PO']);
    expect(exceptions.find((e) => e.code === 'QUANTITY_OVER_PO')?.message).toContain('invoiced 12, ordered 10 (+2)');
    expect(exceptions.find((e) => e.code === 'PRICE_MISMATCH')?.message).toContain('105.00 vs PO 100.00 (+5.00 per unit, +60.00 on this line)');
  });

  it('saves reviewer corrections, re-runs checks and refuses stale edits', async () => {
    actAs('user_alice');
    const invoice = await db.invoice.findUniqueOrThrow({ where: { id: invoiceC } });
    const edit = {
      version: invoice.version,
      vendorName: 'Acme Pvt Ltd', invoiceNumber: 'INV-300', poNumber: 'PO-100',
      // Outside the 7-day window of A and B, which have the same vendor and total.
      invoiceDate: '2026-10-20', dueDate: '2026-11-19', currency: 'INR',
      subtotal: '1000.00', taxTotal: '180.00', total: '1180.00',
      lines: [{ description: 'Widgets', quantity: '10', unitPrice: '100', taxRate: '18', amount: '1000.00' }],
    };

    expect(await saveInvoiceReviewAction(invoiceC, edit)).toEqual({ ok: true });
    expect(await exceptionsOf(invoiceC)).toEqual([]);
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'invoice.edited', targetId: invoiceC } });
    expect((audit.meta as { fields: string[] }).fields).toEqual(expect.arrayContaining(['subtotal', 'taxTotal', 'total']));

    const stale = await saveInvoiceReviewAction(invoiceC, edit);
    expect(stale).toEqual({ ok: false, error: expect.stringContaining('changed since you opened it') });

    const bad = await saveInvoiceReviewAction(invoiceC, { ...edit, version: invoice.version + 1, total: 'abc' });
    expect(bad).toEqual({ ok: false, error: 'Total must be a number.' });
  });

  it('imports POs from CSV and reports bad rows by line number', async () => {
    actAs('user_alice');
    const result = await importPurchaseOrdersAction(
      ['po_number,vendor,currency,order_date,description,quantity,unit_price', 'PO-200,Acme,INR,,Gears,4,25', 'PO-100,Acme,INR,,Dup,1,1', 'PO-201,Acme,INR,,Bad,-1,1'].join('\n')
    );
    expect(result).toEqual({
      ok: true,
      data: { created: 1, errors: [{ line: 3, message: 'PO PO-100 already exists in this workspace.' }, { line: 4, message: 'quantity must be a positive number' }] },
    });
  });

  it('keeps every invoice endpoint closed to other workspaces', async () => {
    actAs('user_bob');
    const bobWs = (await getActiveWorkspace()).workspace;

    expect((await getDocument(new Request('http://localhost'), params({ invoiceId: invoiceA }))).status).toBe(404);
    expect(await saveInvoiceReviewAction(invoiceA, { version: 1, vendorName: 'x', invoiceNumber: null, poNumber: null, invoiceDate: null, dueDate: null, currency: null, subtotal: null, taxTotal: null, total: null, lines: [] })).toEqual({ ok: false, error: 'Invoice not found.' });
    const flag = await db.duplicateFlag.findFirstOrThrow({ where: { invoiceId: invoiceB } });
    expect(await resolveDuplicateAction(flag.id, 'CONFIRMED')).toEqual({ ok: false, error: 'Duplicate flag not found.' });

    // Bob can't fill or register one of Alice's upload slots.
    actAs('user_alice');
    const slotRes = await createSlots(json('http://localhost/api/invoices/uploads', { files: [{ name: 'x.pdf', size: 100, type: 'application/pdf' }] }));
    const aliceDocumentId = (await slotRes.json()).slots[0].documentId;
    actAs('user_bob');
    expect((await putLocal(new Request('http://localhost', { method: 'PUT', body: new Uint8Array(pdf('a', 'bob')) }), params({ documentId: aliceDocumentId }))).status).toBe(404);
    const reg = await (await registerDocuments(json('http://localhost/api/invoices', { documentIds: [aliceDocumentId] }))).json();
    expect(reg.results[0]).toEqual({ documentId: aliceDocumentId, status: 'rejected', message: 'Upload not found.' });

    // Bob's own copy of Alice's file is not a duplicate in Bob's workspace.
    const { result } = await upload(pdf('a'));
    expect(result.status).toBe('queued');
    await waitForExtraction(result.invoiceId);
    expect(await db.invoice.count({ where: { workspaceId: bobWs.id } })).toBe(1);
    expect(await db.duplicateFlag.count({ where: { invoiceId: result.invoiceId } })).toBe(0);

    // Alice's file stays unchanged.
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoiceA } })).vendorName).toBe('Acme Pvt Ltd');
  });

  it('streams the document to its own workspace', async () => {
    actAs('user_alice');
    const res = await getDocument(new Request('http://localhost'), params({ invoiceId: invoiceA }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await res.arrayBuffer()).toString('latin1')).toContain('FIXTURE:a');
  });

  it('keeps viewers from uploading or editing', async () => {
    actAs('user_dave', { orgId: 'org_acme', orgRole: 'org:viewer', orgSlug: 'acme' });
    const res = await createSlots(json('http://localhost/api/invoices/uploads', { files: [{ name: 'x.pdf', size: 10, type: 'application/pdf' }] }));
    expect(res.status).toBe(403);
    expect(await createPurchaseOrderAction({ poNumber: 'P', vendorName: 'V', currency: 'INR', lines: [{ description: 'd', quantity: '1', unitPrice: '1' }] })).toEqual({
      ok: false,
      error: 'Requires OPERATOR role or higher',
    });
  });
});
