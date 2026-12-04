'use server';

import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth/workspace";
import { actionError, type ActionResult } from "@/lib/action-result";
import { createPurchaseOrder, importPurchaseOrdersCsv, setPurchaseOrderStatus } from "@/modules/purchases/service";
import type { CsvRowError } from "@/modules/purchases/csv";

export async function createPurchaseOrderAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const po = await createPurchaseOrder(ctx, input);
    revalidatePath('/w', 'layout');
    return { ok: true, data: { id: po.id } };
  } catch (error) {
    return actionError(error, 'Create purchase order failed');
  }
}

export async function importPurchaseOrdersAction(csvText: string): Promise<ActionResult<{ created: number; errors: CsvRowError[] }>> {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const result = await importPurchaseOrdersCsv(ctx, String(csvText ?? ''));
    revalidatePath('/w', 'layout');
    return { ok: true, data: result };
  } catch (error) {
    return actionError(error, 'Import purchase orders failed');
  }
}

export async function setPurchaseOrderStatusAction(purchaseOrderId: string, status: 'OPEN' | 'CLOSED'): Promise<ActionResult> {
  try {
    if (status !== 'OPEN' && status !== 'CLOSED') return { ok: false, error: 'Invalid status.' };
    const ctx = await requireWorkspace('OPERATOR');
    await setPurchaseOrderStatus(ctx, purchaseOrderId, status);
    revalidatePath('/w', 'layout');
    return { ok: true };
  } catch (error) {
    return actionError(error, 'Update purchase order failed');
  }
}
