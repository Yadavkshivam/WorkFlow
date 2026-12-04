'use server';

import { requireWorkspace } from "@/lib/auth/workspace";
import { actionError, type ActionResult } from "@/lib/action-result";
import { createCheckoutSession, createPortalSession } from "@/modules/billing/stripe";

// Both return a Stripe-hosted URL; the browser navigates there.
export async function startCheckoutAction(planId: string): Promise<ActionResult<{ url: string }>> {
  try {
    const ctx = await requireWorkspace('ADMIN');
    return { ok: true, data: { url: await createCheckoutSession(ctx, planId) } };
  } catch (error) {
    return actionError(error, 'Start checkout failed');
  }
}

export async function openBillingPortalAction(): Promise<ActionResult<{ url: string }>> {
  try {
    const ctx = await requireWorkspace('ADMIN');
    return { ok: true, data: { url: await createPortalSession(ctx) } };
  } catch (error) {
    return actionError(error, 'Open billing portal failed');
  }
}
