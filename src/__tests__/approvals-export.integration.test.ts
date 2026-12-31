/**
 * @jest-environment node
 *
 * Day 4: invoice approval rules and CSV export against a real Postgres.
 *   TEST_DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx jest --runInBand approvals-export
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

import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { settleBackgroundJobs } from '@/test-utils/settle';
import { getActiveWorkspace } from '@/lib/auth/workspace';
import { approveInvoiceAction, createInvoiceExportAction, rejectInvoiceAction, reopenInvoiceAction } from '@/actions/invoices';
import { runInvoiceChecks } from '@/modules/invoices/checks-service';
import { documentNumberKey } from '@/modules/invoices/normalize';
import { GET as downloadExport } from '@/app/api/invoices/exports/[exportId]/route';
import { POST as createExportRoute } from '@/app/api/invoices/exports/route';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL) ? describe : describe.skip;

const ACME = { orgId: 'org_acme', orgSlug: 'acme' };
const asMember = () => (mockSession = { userId: 'user_erin', orgId: ACME.orgId, orgRole: 'org:member', orgSlug: ACME.orgSlug });
const asAdmin = () => (mockSession = { userId: 'user_dave', orgId: ACME.orgId, orgRole: 'org:admin', orgSlug: ACME.orgSlug });
const asViewer = () => (mockSession = { userId: 'user_frank', orgId: ACME.orgId, orgRole: 'org:viewer', orgSlug: ACME.orgSlug });
const asOutsider = () => (mockSession = { userId: 'user_bob', orgId: null, orgRole: null, orgSlug: null });

const D = (value: string) => new Prisma.Decimal(value);
let counter = 0;

// Creates an invoice in review directly (upload/extraction is covered elsewhere).
async function makeInvoice(total = '1180.00', invoiceNumber = `INV-${++counter}`) {
  const { workspace, userId } = await getActiveWorkspace();
  const document = await db.document.create({
    data: { workspaceId: workspace.id, uploadedById: userId, fileName: `${invoiceNumber}.pdf`, mimeType: 'application/pdf', sizeBytes: 10, storageKey: `test/${workspace.id}/${invoiceNumber}-${Date.now()}`, status: 'UPLOADED', sha256: `${invoiceNumber}-${Math.random()}` },
  });
  const invoice = await db.invoice.create({
    data: {
      workspaceId: workspace.id,
      documentId: document.id,
      createdById: userId,
      status: 'NEEDS_REVIEW',
      vendorName: `Vendor ${counter}`,
      vendorKey: `vendor ${counter}`,
      invoiceNumber,
      invoiceNumberKey: invoiceNumber.replace(/[^A-Z0-9]/gi, '').toUpperCase(),
      invoiceDate: new Date('2026-10-01T00:00:00Z'),
      currency: 'INR',
      subtotal: D('1000.00'),
      taxTotal: D('180.00'),
      total: D(total),
      lines: { create: [{ workspaceId: workspace.id, position: 0, description: 'Widgets', quantity: D('10'), unitPrice: D('100'), amount: D('1000.00') }] },
    },
  });
  await runInvoiceChecks(invoice.id, workspace.id);
  return db.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
}

describeDb('invoice approval and export', () => {
  let storageDir: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    delete process.env.R2_ACCOUNT_ID;
    storageDir = mkdtempSync(path.join(tmpdir(), 'nextflow-exports-'));
    process.env.LOCAL_STORAGE_DIR = storageDir;
    await db.$executeRawUnsafe(
      'TRUNCATE "InvoiceExport", "DuplicateFlag", "InvoiceLine", "Invoice", "Document", "PurchaseOrderLine", "PurchaseOrder", "AuditLog", "Usage", "Member", "Workspace" CASCADE'
    );
    // Member, admin and viewer share this team: a plan with enough seats.
    await db.workspace.create({ data: { name: 'Acme', slug: ACME.orgSlug, clerkOrgId: ACME.orgId, plan: 'growth', planStatus: 'active' } });
  });

  afterAll(async () => {
    rmSync(storageDir, { recursive: true, force: true });
    await settleBackgroundJobs();
    await db.$disconnect();
  });

  it('approves a clean invoice once, on the version the approver saw', async () => {
    asMember();
    const invoice = await makeInvoice();

    expect(await approveInvoiceAction(invoice.id, { version: invoice.version - 1 })).toEqual({ ok: false, error: expect.stringContaining('changed since you opened it') });
    expect(await approveInvoiceAction(invoice.id, { version: invoice.version })).toEqual({ ok: true });

    const approved = await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(approved).toEqual(expect.objectContaining({ status: 'APPROVED', approvedById: 'user_erin', approvalOverride: false }));
    expect(await approveInvoiceAction(invoice.id, { version: approved.version })).toEqual({ ok: false, error: 'Only invoices in review can be approved.' });
    expect(await db.auditLog.count({ where: { action: 'invoice.approved', targetId: invoice.id } })).toBe(1);
  });

  it('lets only one of two simultaneous approvals win', async () => {
    asMember();
    const invoice = await makeInvoice();
    const results = await Promise.all([
      approveInvoiceAction(invoice.id, { version: invoice.version }),
      approveInvoiceAction(invoice.id, { version: invoice.version }),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(await db.auditLog.count({ where: { action: 'invoice.approved', targetId: invoice.id } })).toBe(1);
  });

  it('blocks approval while errors are open; only an Admin can override, and must explain why', async () => {
    asMember();
    const invoice = await makeInvoice('1190.00'); // subtotal + tax != total
    expect((invoice.exceptions as unknown as { code: string }[]).map((e) => e.code)).toEqual(['TOTAL_MISMATCH']);

    expect(await approveInvoiceAction(invoice.id, { version: invoice.version })).toEqual({ ok: false, error: expect.stringContaining('Resolve the 1 open error') });
    expect(await approveInvoiceAction(invoice.id, { version: invoice.version, override: true, note: 'trust me' })).toEqual({ ok: false, error: 'Only an Admin can approve an invoice with open errors.' });

    asAdmin();
    expect(await approveInvoiceAction(invoice.id, { version: invoice.version, override: true })).toEqual({ ok: false, error: 'Explain why you are approving despite the errors.' });
    expect(await approveInvoiceAction(invoice.id, { version: invoice.version, override: true, note: 'Vendor confirmed rounding by phone' })).toEqual({ ok: true });

    const approved = await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(approved).toEqual(expect.objectContaining({ status: 'APPROVED', approvalOverride: true, approvalNote: 'Vendor confirmed rounding by phone' }));
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'invoice.approved', targetId: invoice.id } });
    expect(audit.meta).toEqual(expect.objectContaining({ override: true, openErrors: 1 }));
  });

  it('rejects with a reason, and only an Admin can reopen', async () => {
    asMember();
    const invoice = await makeInvoice();
    expect(await rejectInvoiceAction(invoice.id, { version: invoice.version, reason: '' })).toEqual({ ok: false, error: 'Some fields are invalid.' });
    expect(await rejectInvoiceAction(invoice.id, { version: invoice.version, reason: 'Duplicate of a paper invoice' })).toEqual({ ok: true });

    const rejected = await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(rejected).toEqual(expect.objectContaining({ status: 'REJECTED', rejectionReason: 'Duplicate of a paper invoice' }));

    expect(await reopenInvoiceAction(invoice.id, rejected.version)).toEqual({ ok: false, error: 'Requires ADMIN role or higher' });
    asAdmin();
    expect(await reopenInvoiceAction(invoice.id, rejected.version)).toEqual({ ok: true });
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe('NEEDS_REVIEW');
  });

  it('exports only approved invoices, once per idempotency key, and marks them exported', async () => {
    asMember();
    const { workspace } = await getActiveWorkspace();
    const approvedBefore = await db.invoice.findMany({ where: { workspaceId: workspace.id, status: 'APPROVED' }, select: { id: true, invoiceNumber: true } });
    expect(approvedBefore.length).toBe(3);

    const first = await createInvoiceExportAction({ format: 'SUMMARY', idempotencyKey: 'export-key-1' });
    expect(first).toEqual({ ok: true, data: { id: expect.any(String), invoiceCount: 3 } });
    const exportId = first.ok ? first.data!.id : '';

    const again = await createInvoiceExportAction({ format: 'SUMMARY', idempotencyKey: 'export-key-1' });
    expect(again).toEqual(first);
    expect(await db.invoiceExport.count({ where: { workspaceId: workspace.id } })).toBe(1);

    const statuses = await db.invoice.findMany({ where: { id: { in: approvedBefore.map((i) => i.id) } }, select: { status: true, lastExportId: true } });
    expect(statuses.every((row) => row.status === 'EXPORTED' && row.lastExportId === exportId)).toBe(true);

    expect(await createInvoiceExportAction({ format: 'SUMMARY', idempotencyKey: 'export-key-2' })).toEqual({ ok: false, error: 'There are no approved invoices to export.' });

    const res = await downloadExport(new Request('http://localhost'), { params: Promise.resolve({ exportId }) });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="invoices-summary-/);
    const csv = await res.text();
    for (const invoice of approvedBefore) expect(csv).toContain(invoice.invoiceNumber!);
    expect(csv).not.toContain('REJECTED');
    expect(await db.auditLog.count({ where: { action: 'invoice_export.downloaded', targetId: exportId } })).toBe(1);
  });

  it('re-exports already exported invoices only when asked explicitly', async () => {
    asMember();
    const exported = await db.invoice.findFirstOrThrow({ where: { status: 'EXPORTED' } });
    expect(await createInvoiceExportAction({ format: 'LINES', idempotencyKey: 're-export-1', invoiceIds: [exported.id] })).toEqual({
      ok: false,
      error: 'Some selected invoices are not approved (or were already exported).',
    });

    const res = await createExportRoute(
      new Request('http://localhost/api/invoices/exports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format: 'LINES', idempotencyKey: 're-export-2', invoiceIds: [exported.id], includeExported: true }),
      })
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(expect.objectContaining({ invoiceCount: 1, format: 'LINES' }));
  });

  it('keeps exports and approvals closed to viewers and other workspaces', async () => {
    asMember();
    const exportRow = await db.invoiceExport.findFirstOrThrow();
    const invoice = await makeInvoice();

    asViewer();
    expect((await downloadExport(new Request('http://localhost'), { params: Promise.resolve({ exportId: exportRow.id }) })).status).toBe(403);
    expect(await approveInvoiceAction(invoice.id, { version: invoice.version })).toEqual({ ok: false, error: 'Requires OPERATOR role or higher' });

    asOutsider();
    expect((await downloadExport(new Request('http://localhost'), { params: Promise.resolve({ exportId: exportRow.id }) })).status).toBe(404);
    expect(await approveInvoiceAction(invoice.id, { version: invoice.version })).toEqual({ ok: false, error: 'Invoice not found.' });
    expect(await rejectInvoiceAction(invoice.id, { version: invoice.version, reason: 'not mine' })).toEqual({ ok: false, error: 'Invoice not found.' });
    expect(await createInvoiceExportAction({ format: 'SUMMARY', idempotencyKey: 'outsider-1' })).toEqual({ ok: false, error: 'There are no approved invoices to export.' });
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe('NEEDS_REVIEW');
  });

  it('never lets invoices approved at the same moment go over their purchase order together', async () => {
    asMember();
    const { workspace, userId } = await getActiveWorkspace();
    for (let round = 0; round < 3; round += 1) {
      const poNumber = `PO-RACE-${round}`;
      const order = await db.purchaseOrder.create({
        data: {
          workspaceId: workspace.id, createdById: userId, poNumber, poNumberKey: documentNumberKey(poNumber)!, vendorName: 'Racer', vendorKey: 'racer', currency: 'INR', total: D('2500.00'),
          lines: { create: [{ workspaceId: workspace.id, position: 0, description: 'Widgets', quantity: D('25'), unitPrice: D('100'), amount: D('2500.00') }] },
        },
      });
      // Four invoices of 1000 each: every one fits alone, only two fit together.
      const invoices = [];
      for (let i = 0; i < 4; i += 1) {
        const { id } = await makeInvoice();
        await db.invoice.update({ where: { id }, data: { poNumber, vendorName: 'Racer', vendorKey: 'racer', invoiceDate: new Date(Date.UTC(2026, i, 1 + round)) } });
        await db.duplicateFlag.deleteMany({ where: { invoiceId: id } });
        await runInvoiceChecks(id, workspace.id);
        await db.duplicateFlag.updateMany({ where: { invoiceId: id }, data: { resolution: 'NOT_DUPLICATE' } });
        invoices.push(await db.invoice.findUniqueOrThrow({ where: { id } }));
      }
      const results = await Promise.all(invoices.map((invoice) => approveInvoiceAction(invoice.id, { version: invoice.version })));
      expect(results.filter((result) => result.ok)).toHaveLength(2);
      const after = await db.invoice.findMany({ where: { purchaseOrderId: order.id } });
      expect(after.filter((invoice) => invoice.status === 'APPROVED')).toHaveLength(2);
      // The ones that were refused show why.
      const refused = after.filter((invoice) => invoice.status === 'NEEDS_REVIEW');
      expect(refused).toHaveLength(2);
      for (const invoice of refused) expect(JSON.stringify(invoice.exceptions)).toContain('already approved against PO');
    }
  });
});
