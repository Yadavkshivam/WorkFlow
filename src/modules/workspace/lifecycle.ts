import 'server-only';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { InputError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { getStorage } from '@/integrations/storage';
import { maskDefinition, maskSecrets } from '@/lib/execution/mask-secrets';
import { cancelWorkspaceSubscription } from '@/modules/billing/stripe';

export const DELETION_RETENTION_DAYS = 30;

/**
 * Everything the workspace owns, as JSON, for a data-portability request.
 * Left out on purpose: secrets (API key hashes, encrypted webhook secrets,
 * Stripe ids, what is in the headers, addresses and bodies of HTTP steps), idempotency records and file bytes (documents are listed with
 * their metadata; files can be downloaded from each invoice).
 */
export async function exportWorkspaceData(ctx: WorkspaceContext) {
  const workspaceId = ctx.workspace.id;
  const where = { workspaceId };
  const [members, usage, auditLog, workflows, workflowRuns, apps, appVersions, appRecords, appTestCases, reviews, documents, invoices, invoiceLines, duplicateFlags, purchaseOrders, purchaseOrderLines, invoiceExports, leadSources, leads, leadEvents, followUpDrafts, reminders, apiKeys, jobFailures] = await Promise.all([
    db.member.findMany({ where, select: { clerkUserId: true, role: true, createdAt: true } }),
    db.usage.findMany({ where }),
    db.auditLog.findMany({ where, orderBy: { createdAt: 'asc' } }),
    db.workflow.findMany({ where, omit: { undo: true } }),
    db.workflowRun.findMany({ where }),
    db.workflowApp.findMany({ where }),
    db.workflowAppVersion.findMany({ where }),
    db.appRecord.findMany({ where }),
    db.appTestCase.findMany({ where }),
    db.workflowReview.findMany({ where }),
    db.document.findMany({ where, omit: { storageKey: true } }),
    db.invoice.findMany({ where }),
    db.invoiceLine.findMany({ where }),
    db.duplicateFlag.findMany({ where }),
    db.purchaseOrder.findMany({ where }),
    db.purchaseOrderLine.findMany({ where }),
    db.invoiceExport.findMany({ where, omit: { storageKey: true } }),
    db.leadSource.findMany({ where, omit: { secretCiphertext: true } }),
    db.lead.findMany({ where }),
    db.leadEvent.findMany({ where }),
    db.followUpDraft.findMany({ where }),
    db.reminder.findMany({ where }),
    db.workspaceApiKey.findMany({ where, omit: { keyHash: true } }),
    db.jobFailure.findMany({ where, omit: { payload: true } }),
  ]);
  const { stripeCustomerId: _c, stripeSubscriptionId: _s, ...workspace } = ctx.workspace as typeof ctx.workspace & { stripeCustomerId?: unknown; stripeSubscriptionId?: unknown };
  void _c; void _s;

  await recordAudit({ workspaceId, actorId: ctx.userId, action: 'workspace.exported', targetType: 'workspace', targetId: workspaceId });

  return {
    format: 'nextflow-workspace-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    workspace,
    members, usage, auditLog,
    workflows: workflows.map((workflow) => ({ ...workflow, nodes: maskSecrets(workflow.nodes) })),
    workflowRuns: workflowRuns.map((run) => ({ ...run, definition: maskDefinition(run.definition) })),
    apps,
    appVersions: appVersions.map((version) => ({ ...version, nodes: maskSecrets(version.nodes) })),
    appRecords, appTestCases, reviews,
    documents, invoices, invoiceLines, duplicateFlags, purchaseOrders, purchaseOrderLines, invoiceExports,
    leadSources, leads, leadEvents, followUpDrafts, reminders,
    apiKeys, jobFailures,
  };
}

/**
 * Deletes a workspace. The owner must type the workspace slug to confirm.
 * A personal workspace is erased at once (only its owner uses it, and they get
 * a fresh one on their next visit). A team workspace is closed now and erased
 * after DELETION_RETENTION_DAYS, so a mistake can still be undone by support.
 */
export async function deleteWorkspace(ctx: WorkspaceContext, confirmSlug: string) {
  if (confirmSlug.trim() !== ctx.workspace.slug) {
    throw new InputError('Type the workspace name exactly as shown to confirm.');
  }
  // Stop billing first: if Stripe can't be reached the deletion is refused
  // rather than leaving a subscription that nobody can cancel any more.
  await cancelWorkspaceSubscription(ctx.workspace);
  if (ctx.workspace.personalOwnerId) {
    await purgeWorkspace(ctx.workspace.id);
    logger.info('workspace erased', { workspaceId: ctx.workspace.id, actorId: ctx.userId, personal: true });
    return { erased: true as const };
  }
  await db.$transaction(async (tx) => {
    await tx.workspace.update({ where: { id: ctx.workspace.id }, data: { deletedAt: new Date() } });
    await recordAudit({ workspaceId: ctx.workspace.id, actorId: ctx.userId, action: 'workspace.deleted', targetType: 'workspace', targetId: ctx.workspace.id }, tx);
  });
  return { erased: false as const, purgeAfterDays: DELETION_RETENTION_DAYS };
}

/** Removes stored files, then every row (all workspace relations cascade). */
export async function purgeWorkspace(workspaceId: string) {
  const workspace = await db.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, stripeSubscriptionId: true } });
  if (!workspace) return;
  await cancelWorkspaceSubscription(workspace);
  const [documents, exports] = await Promise.all([
    db.document.findMany({ where: { workspaceId }, select: { storageKey: true } }),
    db.invoiceExport.findMany({ where: { workspaceId }, select: { storageKey: true } }),
  ]);
  const storage = getStorage();
  for (const { storageKey } of [...documents, ...exports]) {
    // A missing file must not block erasure; a storage outage must (retry next run).
    await storage.deleteObject(storageKey);
  }
  await db.workspace.delete({ where: { id: workspaceId } });
}

/** Called from the cron route: erases workspaces closed more than the retention period ago. */
export async function purgeDeletedWorkspaces(now = new Date()) {
  const cutoff = new Date(now.getTime() - DELETION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const due = await db.workspace.findMany({ where: { deletedAt: { lt: cutoff } }, select: { id: true }, take: 20 });
  let purged = 0;
  for (const { id } of due) {
    try {
      await purgeWorkspace(id);
      purged += 1;
      logger.info('workspace erased after retention period', { workspaceId: id });
    } catch (error) {
      logger.error('workspace purge failed; will retry', { workspaceId: id, error });
    }
  }
  return purged;
}
