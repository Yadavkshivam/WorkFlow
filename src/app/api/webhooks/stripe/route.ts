import { NextResponse } from 'next/server';
import { constructStripeEvent, handleStripeEvent } from '@/modules/billing/stripe';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';

// Stripe → plan sync. The raw body is required for signature verification;
// /api/webhooks is public in proxy.ts and protected by STRIPE_WEBHOOK_SECRET.
export async function POST(req: Request) {
  const raw = await req.text();

  let event;
  try {
    event = constructStripeEvent(raw, req.headers.get('stripe-signature'));
  } catch (error) {
    logger.warn('Rejected Stripe webhook', { reason: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  try {
    await handleStripeEvent(event);
  } catch (error) {
    logger.error('Stripe webhook handling failed', { type: event.type, id: event.id, error });
    // 500 makes Stripe retry the delivery.
    return NextResponse.json({ error: 'Webhook handling failed' }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
