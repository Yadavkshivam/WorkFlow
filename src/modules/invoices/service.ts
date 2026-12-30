import 'server-only';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { ConflictError, ForbiddenError, InputError, NotFoundError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { incrementUsage } from '@/lib/usage';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { hasRole } from '@/lib/auth/roles';
import { documentStorageKey, getStorage, ObjectTooLargeError, verifiedDocumentStorageKey, type UploadTarget } from '@/integrations/storage';
import {
  MAX_FILES_PER_UPLOAD,
  MAX_UPLOAD_BYTES,
  inspectUploadedFile,
  isAllowedMimeType,
  safeFileName,
} from './files';
import { enqueueInvoiceExtraction } from './extraction';
import { runInvoiceChecks } from './checks-service';
import { assertWithinQuota, remainingQuota } from '@/modules/billing/quota';
import { QuotaExceededError } from '@/lib/errors';
import { documentNumberKey, parseCurrency, parseDecimal, parseIsoDate, vendorKey } from './normalize';


// ── Step 1: reserve upload slots ──────────────────────────────────────────
export const uploadRequestSchema = z.object({
  files: z
    .array(z.object({ name: z.string().min(1).max(255), size: z.number().int().positive(), type: z.string().max(100) }))
    .min(1)
    .max(MAX_FILES_PER_UPLOAD),
});

export type UploadSlot =
  | { name: string; ok: true; documentId: string; upload: UploadTarget }
  | { name: string; ok: false; error: string };

export async function createUploadSlots(ctx: WorkspaceContext, input: z.infer<typeof uploadRequestSchema>): Promise<UploadSlot[]> {
  const storage = getStorage();
  const slots: UploadSlot[] = [];
  // Fast feedback on the plan limit; registration re-checks before counting.
  let remaining = await remainingQuota(ctx.workspace.id, 'invoices');

  for (const file of input.files) {
    if (remaining <= 0) {
      slots.push({ name: file.name, ok: false, error: 'Monthly invoice limit reached for your plan. Upgrade in Settings → Billing.' });
      continue;
    }
    // Declared values are only a fast pre-check; the bytes are verified on registration.
    if (file.size > MAX_UPLOAD_BYTES) {
      slots.push({ name: file.name, ok: false, error: 'The file is larger than 10 MB.' });
      continue;
    }
    if (!isAllowedMimeType(file.type)) {
      slots.push({ name: file.name, ok: false, error: 'Only PDF, PNG and JPEG files are accepted.' });
      continue;
    }

    const id = crypto.randomUUID();
    const storageKey = documentStorageKey(ctx.workspace.id, id);
    await db.document.create({
      data: {
        id,
        workspaceId: ctx.workspace.id,
        uploadedById: ctx.userId,
        fileName: safeFileName(file.name),
        mimeType: file.type,
        sizeBytes: file.size,
        storageKey,
      },
    });
    slots.push({ name: file.name, ok: true, documentId: id, upload: await storage.createUploadTarget(storageKey, id) });
    remaining -= 1;
  }

  return slots;
}

// Local-storage driver only: receives the bytes for a reserved slot.
export async function storeLocalUpload(ctx: WorkspaceContext, documentId: string, bytes: Uint8Array) {
  const storage = getStorage();
  if (storage.kind !== 'local') throw new NotFoundError('Uploads go directly to object storage.');
  const document = await db.document.findFirst({
    where: { id: documentId, workspaceId: ctx.workspace.id, status: 'PENDING_UPLOAD' },
  });
  if (!document) throw new NotFoundError('Upload slot not found.');
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new InputError('The file is larger than 10 MB.');
  await storage.putObject(document.storageKey, bytes, document.mimeType);
}

/**
 * Upload slots that were reserved but never registered (the browser closed, or
 * someone kept the URL). Rejecting them deletes their bytes, which no other
 * step would ever do. Called from the cron route.
 */
export async function expireAbandonedUploads(now = new Date()) {
  const cutoff = new Date(now.getTime() - 60 * 60 * 1000);
  const stale = await db.document.findMany({
    where: { status: 'PENDING_UPLOAD', createdAt: { lt: cutoff } },
    select: { id: true, storageKey: true },
    take: 200,
  });
  for (const document of stale) await rejectDocument(document.id, document.storageKey, 'Upload expired');
  return stale.length;
}

// ── Step 2: verify the stored bytes and create invoices ───────────────────
export const registerRequestSchema = z.object({
  documentIds: z.array(z.string().uuid()).min(1).max(MAX_FILES_PER_UPLOAD),
});

export type RegisterResult =
  | { documentId: string; status: 'queued'; invoiceId: string }
  | { documentId: string; status: 'duplicate'; invoiceId: string | null; message: string }
  | { documentId: string; status: 'rejected'; message: string };

async function rejectDocument(documentId: string, storageKey: string, reason: string) {
  await db.document.update({ where: { id: documentId }, data: { status: 'REJECTED', rejectReason: reason } });
  await getStorage().deleteObject(storageKey).catch(() => undefined);
}

export async function registerUploadedDocuments(ctx: WorkspaceContext, documentIds: string[]): Promise<RegisterResult[]> {
  const storage = getStorage();
  const results: RegisterResult[] = [];

  for (const documentId of documentIds) {
    const document = await db.document.findFirst({
      where: { id: documentId, workspaceId: ctx.workspace.id },
      include: { invoice: { select: { id: true } } },
    });
    if (!document) {
      results.push({ documentId, status: 'rejected', message: 'Upload not found.' });
      continue;
    }
    // Retried registration of an already accepted document is a no-op.
    if (document.status === 'UPLOADED' && document.invoice) {
      results.push({ documentId, status: 'queued', invoiceId: document.invoice.id });
      continue;
    }
    if (document.status !== 'PENDING_UPLOAD') {
      results.push({ documentId, status: 'rejected', message: document.rejectReason ?? 'Upload was rejected.' });
      continue;
    }

    let bytes: Uint8Array | null;
    try {
      bytes = await storage.getObject(document.storageKey, MAX_UPLOAD_BYTES);
    } catch (error) {
      if (!(error instanceof ObjectTooLargeError)) throw error;
      await rejectDocument(document.id, document.storageKey, 'The file is larger than 10 MB.');
      results.push({ documentId, status: 'rejected', message: 'The file is larger than 10 MB.' });
      continue;
    }
    if (!bytes) {
      results.push({ documentId, status: 'rejected', message: 'The file was not uploaded.' });
      continue;
    }

    const check = inspectUploadedFile(bytes);
    if (!check.ok) {
      await rejectDocument(document.id, document.storageKey, check.reason);
      results.push({ documentId, status: 'rejected', message: check.reason });
      continue;
    }

    const existing = await db.document.findFirst({
      where: { workspaceId: ctx.workspace.id, sha256: check.sha256, status: 'UPLOADED' },
      include: { invoice: { select: { id: true, invoiceNumber: true } } },
    });
    if (existing?.id === document.id && existing.invoice) {
      // Registered by a second request since we loaded it: not a duplicate of itself.
      results.push({ documentId, status: 'queued', invoiceId: existing.invoice.id });
      continue;
    }
    if (existing) {
      const message = `This exact file was already uploaded${existing.invoice?.invoiceNumber ? ` as invoice ${existing.invoice.invoiceNumber}` : ''}.`;
      await rejectDocument(document.id, document.storageKey, 'Duplicate file');
      results.push({ documentId, status: 'duplicate', invoiceId: existing.invoice?.id ?? null, message });
      continue;
    }

    try {
      await assertWithinQuota(ctx.workspace.id, 'invoices');
    } catch (error) {
      if (!(error instanceof QuotaExceededError)) throw error;
      await rejectDocument(document.id, document.storageKey, 'Plan limit reached');
      results.push({ documentId, status: 'rejected', message: error.message });
      continue;
    }

    // Keep exactly the bytes that were checked: later extraction reads this
    // copy, so re-uploading through the still-valid URL changes nothing.
    const verifiedKey = verifiedDocumentStorageKey(ctx.workspace.id, document.id);
    await storage.putObject(verifiedKey, bytes, check.mimeType);

    let invoiceId: string;
    try {
      const invoice = await db.$transaction(async (tx) => {
        await tx.document.update({
          where: { id: document.id },
          data: { status: 'UPLOADED', storageKey: verifiedKey, mimeType: check.mimeType, sizeBytes: check.sizeBytes, sha256: check.sha256, pages: check.pages },
        });
        const created = await tx.invoice.create({
          data: { workspaceId: ctx.workspace.id, documentId: document.id, createdById: ctx.userId },
        });
        await incrementUsage(ctx.workspace.id, { invoices: 1 }, tx);
        await recordAudit(
          { workspaceId: ctx.workspace.id, actorId: ctx.userId, action: 'invoice.uploaded', targetType: 'invoice', targetId: created.id, meta: { documentId: document.id, pages: check.pages } },
          tx
        );
        return created;
      });

      invoiceId = invoice.id;
    } catch (error) {
      // The invoice may exist all the same: a second request registered this
      // document at the same moment, or the connection dropped just after the
      // commit. Its file is the checked copy, so it must be kept.
      const saved = await db.document.findUnique({ where: { id: document.id }, select: { status: true, invoice: { select: { id: true } } } });
      if (saved?.status === 'UPLOADED' && saved.invoice) {
        results.push({ documentId, status: 'queued', invoiceId: saved.invoice.id });
        continue;
      }
      await storage.deleteObject(verifiedKey).catch(() => undefined);
      // Two identical files registered at the same moment: the unique hash index decides.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        await rejectDocument(document.id, document.storageKey, 'Duplicate file');
        results.push({ documentId, status: 'duplicate', invoiceId: null, message: 'This exact file was already uploaded.' });
        continue;
      }
      throw error;
    }

    // The invoice is saved: nothing from here on may delete the checked copy.
    await storage.deleteObject(document.storageKey).catch(() => undefined);
    try {
      await enqueueInvoiceExtraction(invoiceId, ctx.workspace.id);
    } catch (error) {
      // Already marked FAILED with a Retry button; the other files still go on.
      logger.error('Queueing invoice extraction failed', { invoiceId, error });
    }
    results.push({ documentId, status: 'queued', invoiceId });
  }

  return results;
}

// ── Review edits ──────────────────────────────────────────────────────────
const decimalString = z.string().max(32).nullable();

export const reviewInputSchema = z.object({
  version: z.number().int(),
  vendorName: z.string().max(200).nullable(),
  invoiceNumber: z.string().max(100).nullable(),
  poNumber: z.string().max(100).nullable(),
  invoiceDate: z.string().max(10).nullable(),
  dueDate: z.string().max(10).nullable(),
  currency: z.string().max(3).nullable(),
  subtotal: decimalString,
  taxTotal: decimalString,
  total: decimalString,
  lines: z
    .array(
      z.object({
        description: z.string().max(500),
        quantity: decimalString,
        unitPrice: decimalString,
        taxRate: decimalString,
        amount: decimalString,
      })
    )
    .max(200),
});

export type ReviewInput = z.infer<typeof reviewInputSchema>;

const EDITABLE_STATUSES = ['NEEDS_REVIEW', 'FAILED'] as const;

export async function saveInvoiceReview(ctx: WorkspaceContext, invoiceId: string, rawInput: unknown) {
  const input = reviewInputSchema.parse(rawInput);
  const workspaceId = ctx.workspace.id;

  const parseOptionalDecimal = (value: string | null, label: string) => {
    if (value === null || value.trim() === '') return null;
    const parsed = parseDecimal(value);
    if (!parsed) throw new InputError(`${label} must be a number.`);
    return parsed;
  };
  const parseOptionalDate = (value: string | null, label: string) => {
    if (value === null || value.trim() === '') return null;
    const parsed = parseIsoDate(value);
    if (!parsed) throw new InputError(`${label} must be a date (YYYY-MM-DD).`);
    return parsed;
  };
  const text = (value: string | null) => (value && value.trim() ? value.trim() : null);
  if (input.currency && input.currency.trim() && !parseCurrency(input.currency)) {
    throw new InputError('Currency must be a 3-letter code such as INR or USD.');
  }

  const data = {
    vendorName: text(input.vendorName),
    invoiceNumber: text(input.invoiceNumber),
    poNumber: text(input.poNumber),
    invoiceDate: parseOptionalDate(input.invoiceDate, 'Invoice date'),
    dueDate: parseOptionalDate(input.dueDate, 'Due date'),
    currency: input.currency ? parseCurrency(input.currency) : null,
    subtotal: parseOptionalDecimal(input.subtotal, 'Subtotal'),
    taxTotal: parseOptionalDecimal(input.taxTotal, 'Tax'),
    total: parseOptionalDecimal(input.total, 'Total'),
  };
  const lines = input.lines
    .filter((line) => line.description.trim() || line.amount)
    .map((line, position) => ({
      workspaceId,
      invoiceId,
      position,
      description: line.description.trim() || `Line ${position + 1}`,
      quantity: parseOptionalDecimal(line.quantity, `Line ${position + 1} quantity`),
      unitPrice: parseOptionalDecimal(line.unitPrice, `Line ${position + 1} unit price`),
      taxRate: parseOptionalDecimal(line.taxRate, `Line ${position + 1} tax rate`),
      amount: parseOptionalDecimal(line.amount, `Line ${position + 1} amount`),
    }));

  const before = await db.invoice.findFirst({ where: { id: invoiceId, workspaceId } });
  if (!before) throw new NotFoundError('Invoice not found.');

  const same = (a: unknown, b: unknown) => {
    if (a === null || b === null) return a === b;
    if (a instanceof Prisma.Decimal && b instanceof Prisma.Decimal) return a.eq(b);
    if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
    return a === b;
  };
  const changedFields = (Object.keys(data) as Array<keyof typeof data>).filter((key) => !same(before[key], data[key]));

  await db.$transaction(async (tx) => {
    // Optimistic lock: the edit must be based on the latest version, and only
    // invoices still in review can change.
    const { count } = await tx.invoice.updateMany({
      where: { id: invoiceId, workspaceId, version: input.version, status: { in: [...EDITABLE_STATUSES] } },
      data: {
        ...data,
        vendorKey: vendorKey(data.vendorName),
        invoiceNumberKey: documentNumberKey(data.invoiceNumber),
        status: 'NEEDS_REVIEW',
        extractionError: null,
        version: { increment: 1 },
      },
    });
    if (count === 0) {
      throw new ConflictError('This invoice changed since you opened it, or it is no longer editable. Reload and try again.');
    }
    await tx.invoiceLine.deleteMany({ where: { invoiceId, workspaceId } });
    if (lines.length > 0) await tx.invoiceLine.createMany({ data: lines });
    await recordAudit(
      { workspaceId, actorId: ctx.userId, action: 'invoice.edited', targetType: 'invoice', targetId: invoiceId, meta: { fields: changedFields, lines: lines.length } },
      tx
    );
  });

  return runInvoiceChecks(invoiceId, workspaceId);
}

export async function resolveDuplicateFlag(ctx: WorkspaceContext, flagId: string, resolution: 'NOT_DUPLICATE' | 'CONFIRMED' | 'OPEN') {
  const workspaceId = ctx.workspace.id;
  const flag = await db.duplicateFlag.findFirst({ where: { id: flagId, workspaceId } });
  if (!flag) throw new NotFoundError('Duplicate flag not found.');
  // Clearing a duplicate flag removes an error that otherwise needs an Admin's
  // override to approve, so clearing (or reopening a confirmed one) needs one too.
  if ((resolution === 'NOT_DUPLICATE' || flag.resolution === 'CONFIRMED') && !hasRole(ctx.role, 'ADMIN')) {
    throw new ForbiddenError('Only an Owner or Admin can clear a duplicate flag.');
  }

  await db.$transaction(async (tx) => {
    await tx.duplicateFlag.update({
      where: { id: flag.id },
      data: { resolution, resolvedById: resolution === 'OPEN' ? null : ctx.userId, resolvedAt: resolution === 'OPEN' ? null : new Date() },
    });
    await recordAudit(
      { workspaceId, actorId: ctx.userId, action: 'invoice.duplicate_resolved', targetType: 'invoice', targetId: flag.invoiceId, meta: { candidateId: flag.candidateId, resolution } },
      tx
    );
  });

  return runInvoiceChecks(flag.invoiceId, workspaceId);
}

export async function reprocessInvoice(ctx: WorkspaceContext, invoiceId: string) {
  const workspaceId = ctx.workspace.id;
  const { count } = await db.invoice.updateMany({
    where: { id: invoiceId, workspaceId, status: 'FAILED' },
    data: { status: 'UPLOADED', extractionError: null },
  });
  if (count === 0) throw new ConflictError('Only invoices whose extraction failed can be reprocessed.');
  await recordAudit({ workspaceId, actorId: ctx.userId, action: 'invoice.reprocessed', targetType: 'invoice', targetId: invoiceId });
  await enqueueInvoiceExtraction(invoiceId, workspaceId);
}
