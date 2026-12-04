import 'server-only';
import { z } from 'zod';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { ConflictError, InputError, NotFoundError } from '@/lib/errors';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { getStorage } from '@/integrations/storage';
import { buildInvoiceCsv } from './export-csv';

export const MAX_EXPORT_INVOICES = 5000;

export const exportInputSchema = z.object({
  format: z.enum(['SUMMARY', 'LINES']),
  // Retry-safe: the same key returns the export already made.
  idempotencyKey: z.string().min(8).max(100),
  // Omit to export every approved, not yet exported invoice.
  invoiceIds: z.array(z.string().uuid()).max(MAX_EXPORT_INVOICES).optional(),
  // Allow invoices already exported once (explicit re-export).
  includeExported: z.boolean().optional().default(false),
});

const exportFileName = (createdAt: Date, format: string) =>
  `invoices-${format.toLowerCase()}-${createdAt.toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;

/**
 * Builds a CSV of approved invoices, stores it privately, and marks those
 * invoices EXPORTED in the same transaction that records the export. Only
 * approved (or, when asked, already exported) invoices can ever be included.
 */
export async function createInvoiceExport(ctx: WorkspaceContext, rawInput: unknown) {
  const input = exportInputSchema.parse(rawInput);
  const workspaceId = ctx.workspace.id;

  const existing = await db.invoiceExport.findUnique({
    where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: input.idempotencyKey } },
  });
  if (existing) return existing;

  const statuses = input.includeExported ? (['APPROVED', 'EXPORTED'] as const) : (['APPROVED'] as const);
  const invoices = await db.invoice.findMany({
    where: {
      workspaceId,
      status: { in: [...statuses] },
      ...(input.invoiceIds ? { id: { in: input.invoiceIds } } : {}),
    },
    orderBy: [{ approvedAt: 'asc' }, { createdAt: 'asc' }],
    take: MAX_EXPORT_INVOICES,
    include: { lines: { orderBy: { position: 'asc' } } },
  });

  if (input.invoiceIds && invoices.length !== new Set(input.invoiceIds).size) {
    throw new InputError('Some selected invoices are not approved (or were already exported).');
  }
  if (invoices.length === 0) throw new InputError('There are no approved invoices to export.');

  const id = crypto.randomUUID();
  const createdAt = new Date();
  const storageKey = `workspaces/${workspaceId}/exports/${id}.csv`;
  const storage = getStorage();
  await storage.putObject(storageKey, new TextEncoder().encode(buildInvoiceCsv(invoices, input.format)), 'text/csv');

  const approvedIds = invoices.filter((invoice) => invoice.status === 'APPROVED').map((invoice) => invoice.id);
  try {
    return await db.$transaction(async (tx) => {
      // Another export may have taken these invoices since we read them.
      const { count } = await tx.invoice.updateMany({
        where: { workspaceId, id: { in: approvedIds }, status: 'APPROVED' },
        data: { status: 'EXPORTED', exportedAt: createdAt, lastExportId: id },
      });
      if (count !== approvedIds.length) throw new ConflictError('Some invoices were exported by someone else just now. Try again.');

      const reExported = invoices.length - approvedIds.length;
      if (reExported > 0) {
        await tx.invoice.updateMany({
          where: { workspaceId, id: { in: invoices.map((invoice) => invoice.id) }, status: 'EXPORTED' },
          data: { lastExportId: id },
        });
      }

      const created = await tx.invoiceExport.create({
        data: {
          id,
          workspaceId,
          createdById: ctx.userId,
          format: input.format,
          invoiceIds: invoices.map((invoice) => invoice.id),
          invoiceCount: invoices.length,
          storageKey,
          idempotencyKey: input.idempotencyKey,
          createdAt,
        },
      });
      await recordAudit(
        {
          workspaceId,
          actorId: ctx.userId,
          action: 'invoice_export.created',
          targetType: 'invoice_export',
          targetId: id,
          meta: { format: input.format, invoices: invoices.length, reExported },
        },
        tx
      );
      return created;
    });
  } catch (error) {
    await storage.deleteObject(storageKey).catch(() => undefined);
    throw error;
  }
}

export async function getExportDownload(ctx: WorkspaceContext, exportId: string) {
  const workspaceId = ctx.workspace.id;
  const record = await db.invoiceExport.findFirst({ where: { id: exportId, workspaceId } });
  if (!record) throw new NotFoundError('Export not found.');

  await recordAudit({ workspaceId, actorId: ctx.userId, action: 'invoice_export.downloaded', targetType: 'invoice_export', targetId: exportId });

  const fileName = exportFileName(record.createdAt, record.format);
  const storage = getStorage();
  const url = await storage.createDownloadUrl(record.storageKey, fileName, 'text/csv');
  if (url) return { kind: 'redirect' as const, url };

  const bytes = await storage.getObject(record.storageKey);
  if (!bytes) throw new NotFoundError('The export file is missing.');
  return { kind: 'bytes' as const, bytes, fileName };
}
