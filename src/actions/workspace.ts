'use server';

import { requireWorkspace } from '@/lib/auth/workspace';
import { actionError, type ActionResult } from '@/lib/action-result';
import { deleteWorkspace } from '@/modules/workspace/lifecycle';

export async function deleteWorkspaceAction(confirmSlug: string): Promise<ActionResult<{ erased: boolean }>> {
  try {
    const ctx = await requireWorkspace('OWNER');
    const result = await deleteWorkspace(ctx, String(confirmSlug ?? ''));
    return { ok: true, data: { erased: result.erased } };
  } catch (error) {
    return actionError(error, 'Delete workspace failed:');
  }
}
