'use server';

import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth/workspace";
import { actionError, type ActionResult } from "@/lib/action-result";
import { reprocessInvoice, resolveDuplicateFlag, saveInvoiceReview } from "@/modules/invoices/service";
import { approveInvoice, rejectInvoice, reopenInvoice } from "@/modules/invoices/approval";
import { createInvoiceExport } from "@/modules/invoices/export";

function revalidateInvoicePages() {
  revalidatePath('/w', 'layout');
}

export async function saveInvoiceReviewAction(invoiceId: string, input: unknown): Promise<ActionResult> {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    await saveInvoiceReview(ctx, invoiceId, input);
    revalidateInvoicePages();
    return { ok: true };
  } catch (error) {
    return actionError(error, 'Save invoice review failed');
  }
}

export async function resolveDuplicateAction(flagId: string, resolution: 'NOT_DUPLICATE' | 'CONFIRMED' | 'OPEN'): Promise<ActionResult> {
  try {
    if (!['NOT_DUPLICATE', 'CONFIRMED', 'OPEN'].includes(resolution)) return { ok: false, error: 'Invalid choice.' };
    const ctx = await requireWorkspace('OPERATOR');
    await resolveDuplicateFlag(ctx, flagId, resolution);
    revalidateInvoicePages();
    return { ok: true };
  } catch (error) {
    return actionError(error, 'Resolve duplicate failed');
  }
}

export async function reprocessInvoiceAction(invoiceId: string): Promise<ActionResult> {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    await reprocessInvoice(ctx, invoiceId);
    revalidateInvoicePages();
    return { ok: true };
  } catch (error) {
    return actionError(error, 'Reprocess invoice failed');
  }
}

export async function approveInvoiceAction(invoiceId: string, input: unknown): Promise<ActionResult> {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    await approveInvoice(ctx, invoiceId, input);
    revalidateInvoicePages();
    return { ok: true };
  } catch (error) {
    return actionError(error, 'Approve invoice failed');
  }
}

export async function rejectInvoiceAction(invoiceId: string, input: unknown): Promise<ActionResult> {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    await rejectInvoice(ctx, invoiceId, input);
    revalidateInvoicePages();
    return { ok: true };
  } catch (error) {
    return actionError(error, 'Reject invoice failed');
  }
}

export async function reopenInvoiceAction(invoiceId: string, version: number): Promise<ActionResult> {
  try {
    const ctx = await requireWorkspace('ADMIN');
    await reopenInvoice(ctx, invoiceId, Number(version));
    revalidateInvoicePages();
    return { ok: true };
  } catch (error) {
    return actionError(error, 'Reopen invoice failed');
  }
}

export async function createInvoiceExportAction(input: unknown): Promise<ActionResult<{ id: string; invoiceCount: number }>> {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const created = await createInvoiceExport(ctx, input);
    revalidateInvoicePages();
    return { ok: true, data: { id: created.id, invoiceCount: created.invoiceCount } };
  } catch (error) {
    return actionError(error, 'Create invoice export failed');
  }
}
