'use server';

import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/auth/workspace';
import { actionError, type ActionResult } from '@/lib/action-result';
import { InputError } from '@/lib/errors';
import { approveConnection, disconnectChrome, listChromes, parseConnectRequest } from '@/modules/apps/chrome';

/** The Connect button on /connect/chrome. Goes to the extension when it worked. */
export async function connectChrome(_before: { error: string } | null, form: FormData): Promise<{ error: string }> {
  let destination: string;
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const request = parseConnectRequest(Object.fromEntries(form));
    if (typeof request === 'string') throw new InputError('This connection request is not valid. Press Connect in the extension again.');
    // Exactly what the page showed. It may have been changed in another tab since.
    if (form.get('workspace_id') !== ctx.workspace.id) throw new InputError('You switched to another workspace in the meantime. Reload this page to see which one.');
    destination = await approveConnection(ctx, request);
  } catch (error) {
    return { error: actionError(error, 'Connecting Chrome failed').error };
  }
  redirect(destination);
}

export async function loadChromes() {
  try {
    return { ok: true as const, data: await listChromes(await requireWorkspace('VIEWER')) };
  } catch (error) {
    return actionError(error, 'Load Chrome connections failed');
  }
}

// Also for Viewers: someone whose role was lowered can still clean up.
export async function removeChrome(connectionId: string): Promise<ActionResult> {
  try {
    await disconnectChrome(await requireWorkspace('VIEWER'), connectionId);
    return { ok: true };
  } catch (error) {
    return actionError(error, 'Disconnect Chrome failed');
  }
}
