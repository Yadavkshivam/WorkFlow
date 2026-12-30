import 'server-only';
import { tasks } from '@trigger.dev/sdk/v3';
import { db } from '@/lib/db';
import { incrementUsage } from '@/lib/usage';
import { getStorage } from '@/integrations/storage';
import { ExtractionError, getInvoiceExtractor } from '@/integrations/ai/invoice-extractor';
import { isAllowedMimeType } from './files';
import { toInvoiceFields } from './extraction-schema';
import { documentNumberKey, vendorKey } from './normalize';
import { runInvoiceChecks } from './checks-service';
import { assertWithinQuota } from '@/modules/billing/quota';
import { QuotaExceededError } from '@/lib/errors';
import type { extractInvoiceTask } from '@/trigger/extractInvoice';
import { inlineJobAttempts, runInBackground } from '@/lib/background';
import { resolveJobFailures } from '@/lib/jobs';
import { logger } from '@/lib/logger';

/**
 * Reads the stored file, asks the AI for fields, saves them and runs the checks.
 * Idempotent: a finished invoice is left alone. Throws on retryable failures so
 * the job runner retries; marks the invoice FAILED with a user-safe message.
 */
export async function extractInvoice(invoiceId: string, workspaceId: string) {
  const invoice = await db.invoice.findFirst({
    where: { id: invoiceId, workspaceId },
    include: { document: true },
  });
  if (!invoice) throw new Error(`Invoice ${invoiceId} not found in workspace ${workspaceId}`);
  if (!['UPLOADED', 'EXTRACTING', 'FAILED'].includes(invoice.status)) return;

  await db.invoice.updateMany({
    where: { id: invoiceId, workspaceId },
    data: { status: 'EXTRACTING', extractionError: null },
  });

  try {
    const { document } = invoice;
    if (!isAllowedMimeType(document.mimeType)) throw new ExtractionError('Unsupported file type.');
    const bytes = await getStorage().getObject(document.storageKey);
    if (!bytes) throw new ExtractionError('The uploaded file is missing from storage.');

    try {
      await assertWithinQuota(workspaceId, 'aiCalls');
    } catch (error) {
      if (error instanceof QuotaExceededError) throw new ExtractionError(error.message);
      throw error;
    }
    const result = await getInvoiceExtractor().extract({ bytes, mimeType: document.mimeType });
    await incrementUsage(workspaceId, { aiCalls: 1, tokens: result.tokens });

    if (!result.data.is_invoice) {
      throw new ExtractionError('This document does not look like an invoice.');
    }

    const fields = toInvoiceFields(result.data);
    await db.$transaction(async (tx) => {
      await tx.invoiceLine.deleteMany({ where: { invoiceId, workspaceId } });
      await tx.invoice.updateMany({
        where: { id: invoiceId, workspaceId },
        data: {
          status: 'NEEDS_REVIEW',
          vendorName: fields.vendorName,
          vendorKey: vendorKey(fields.vendorName),
          invoiceNumber: fields.invoiceNumber,
          invoiceNumberKey: documentNumberKey(fields.invoiceNumber),
          poNumber: fields.poNumber,
          invoiceDate: fields.invoiceDate,
          dueDate: fields.dueDate,
          currency: fields.currency,
          subtotal: fields.subtotal,
          taxTotal: fields.taxTotal,
          total: fields.total,
          confidence: fields.confidence,
          extractionModel: result.model,
          extractedAt: new Date(),
          extractionError: null,
          version: { increment: 1 },
        },
      });
      if (fields.lines.length > 0) {
        await tx.invoiceLine.createMany({
          data: fields.lines.map((line) => ({ ...line, invoiceId, workspaceId })),
        });
      }
    });

    await runInvoiceChecks(invoiceId, workspaceId);
    await resolveJobFailures(workspaceId, 'invoice', invoiceId);
  } catch (error) {
    const safeMessage = error instanceof ExtractionError ? error.message : 'Extraction failed unexpectedly.';
    if (!(error instanceof ExtractionError)) logger.error('Invoice extraction failed', { invoiceId, error });

    await db.invoice.updateMany({
      where: { id: invoiceId, workspaceId },
      data: { status: 'FAILED', extractionError: safeMessage },
    });

    const retryable = !(error instanceof ExtractionError) || error.retryable;
    if (retryable) throw error;
  }
}

// Durable queue in deployed environments; inline background work in local
// development, the same convention as /api/execute.
export async function enqueueInvoiceExtraction(invoiceId: string, workspaceId: string) {
  if (process.env.TRIGGER_PROJECT_REF) {
    try {
      await tasks.trigger<typeof extractInvoiceTask>('extract-invoice', { invoiceId, workspaceId });
    } catch (error) {
      // Without this the invoice would wait in UPLOADED forever; FAILED can be retried.
      await db.invoice.updateMany({
        where: { id: invoiceId, workspaceId, status: 'UPLOADED' },
        data: { status: 'FAILED', extractionError: 'The invoice could not be queued for reading.' },
      });
      throw error;
    }
    return;
  }

  runInBackground(`Inline invoice extraction ${invoiceId}`, () => extractInvoice(invoiceId, workspaceId), {
    attempts: inlineJobAttempts(),
    deadLetter: { job: 'extract-invoice', workspaceId, targetType: 'invoice', targetId: invoiceId, payload: { invoiceId, workspaceId } },
  });
}
