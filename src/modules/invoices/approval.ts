import 'server-only';
import { z } from 'zod';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { ConflictError, ForbiddenError, InputError, NotFoundError } from '@/lib/errors';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { hasRole } from '@/lib/auth/roles';
import { runInvoiceChecks, runInvoiceChecksIn } from './checks-service';
import { errorCount } from './checks';

export const approveInputSchema = z.object({
  version: z.number().int(),
  override: z.boolean().optional().default(false),
  note: z.string().trim().max(1000).optional(),
});

export const rejectInputSchema = z.object({
  version: z.number().int(),
  reason: z.string().trim().min(3, 'Give a reason for rejecting.').max(1000),
});

/**
 * Approves an invoice still in review. Checks are re-run first so the decision
 * uses current results; open errors block approval unless an Admin overrides
 * with a note. The status change is a single conditional update on the
 * version the approver saw, so two concurrent approvals cannot both succeed.
 * The checks run in the same transaction with the purchase order locked: a
 * second invoice for that order waits, and is then checked against the first.
 */
export async function approveInvoice(ctx: WorkspaceContext, invoiceId: string, rawInput: unknown) {
  const input = approveInputSchema.parse(rawInput);
  const workspaceId = ctx.workspace.id;

  const invoice = await db.invoice.findFirst({ where: { id: invoiceId, workspaceId }, select: { status: true, version: true } });
  if (!invoice) throw new NotFoundError('Invoice not found.');
  if (invoice.status !== 'NEEDS_REVIEW') throw new ConflictError('Only invoices in review can be approved.');
  if (invoice.version !== input.version) throw new ConflictError('This invoice changed since you opened it. Reload and try again.');

  const refused = await db.$transaction(async (tx) => {
    const checks = await runInvoiceChecksIn(tx, invoiceId, workspaceId, { lock: true });
    const errors = errorCount(checks?.exceptions ?? []);
    if (errors > 0) {
      // Returned, not thrown: the new check results are kept, so the page shows them.
      if (!input.override) return new ConflictError(`Resolve the ${errors} open error${errors === 1 ? '' : 's'} first, or ask an Admin to approve with a note.`);
      if (!hasRole(ctx.role, 'ADMIN')) return new ForbiddenError('Only an Admin can approve an invoice with open errors.');
      if (!input.note || input.note.length < 5) return new InputError('Explain why you are approving despite the errors.');
    }

    const { count } = await tx.invoice.updateMany({
      where: { id: invoiceId, workspaceId, status: 'NEEDS_REVIEW', version: input.version },
      data: {
        status: 'APPROVED',
        approvedById: ctx.userId,
        approvedAt: new Date(),
        approvalOverride: errors > 0,
        approvalNote: input.note || null,
        rejectedById: null,
        rejectedAt: null,
        rejectionReason: null,
        version: { increment: 1 },
      },
    });
    if (count === 0) throw new ConflictError('This invoice changed since you opened it. Reload and try again.');
    await recordAudit(
      {
        workspaceId,
        actorId: ctx.userId,
        action: 'invoice.approved',
        targetType: 'invoice',
        targetId: invoiceId,
        meta: { override: errors > 0, openErrors: errors, version: input.version },
      },
      tx
    );
    return null;
  }, { maxWait: 10_000, timeout: 20_000 }); // may wait for another approval on the same order
  if (refused) throw refused;
}

export async function rejectInvoice(ctx: WorkspaceContext, invoiceId: string, rawInput: unknown) {
  const input = rejectInputSchema.parse(rawInput);
  const workspaceId = ctx.workspace.id;

  await db.$transaction(async (tx) => {
    const { count } = await tx.invoice.updateMany({
      where: { id: invoiceId, workspaceId, status: { in: ['NEEDS_REVIEW', 'FAILED'] }, version: input.version },
      data: {
        status: 'REJECTED',
        rejectedById: ctx.userId,
        rejectedAt: new Date(),
        rejectionReason: input.reason,
        version: { increment: 1 },
      },
    });
    if (count === 0) {
      const exists = await tx.invoice.count({ where: { id: invoiceId, workspaceId } });
      if (!exists) throw new NotFoundError('Invoice not found.');
      throw new ConflictError('This invoice changed or is no longer in review. Reload and try again.');
    }
    await recordAudit(
      { workspaceId, actorId: ctx.userId, action: 'invoice.rejected', targetType: 'invoice', targetId: invoiceId, meta: { reason: input.reason } },
      tx
    );
  });
}

// Admin-only: send an approved or rejected (not yet exported) invoice back to review.
export async function reopenInvoice(ctx: WorkspaceContext, invoiceId: string, version: number) {
  if (!hasRole(ctx.role, 'ADMIN')) throw new ForbiddenError('Only an Admin can reopen an invoice.');
  const workspaceId = ctx.workspace.id;

  await db.$transaction(async (tx) => {
    const { count } = await tx.invoice.updateMany({
      where: { id: invoiceId, workspaceId, status: { in: ['APPROVED', 'REJECTED'] }, version },
      data: {
        status: 'NEEDS_REVIEW',
        approvedById: null,
        approvedAt: null,
        approvalOverride: false,
        approvalNote: null,
        rejectedById: null,
        rejectedAt: null,
        rejectionReason: null,
        version: { increment: 1 },
      },
    });
    if (count === 0) throw new ConflictError('Only approved or rejected invoices that have not been exported can be reopened.');
    await recordAudit({ workspaceId, actorId: ctx.userId, action: 'invoice.reopened', targetType: 'invoice', targetId: invoiceId }, tx);
  });

  await runInvoiceChecks(invoiceId, workspaceId);
}
