import 'server-only';
import Stripe from 'stripe';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { ForbiddenError, type WorkspaceContext } from '@/lib/auth/workspace';
import { hasRole } from '@/lib/auth/roles';
import { InputError } from '@/lib/errors';
import { getUserContact } from '@/lib/members';
import { PAID_PLANS, planForPriceId, stripePriceId, type PlanId } from './plans';
import { logger } from '@/lib/logger';

let client: Stripe | null = null;

export function billingConfigured() {
  return Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_STARTER && process.env.STRIPE_PRICE_GROWTH);
}

export function getStripe() {
  if (!process.env.STRIPE_SECRET_KEY) throw new InputError('Billing is not configured yet.');
  client ??= new Stripe(process.env.STRIPE_SECRET_KEY);
  return client;
}

function appUrl() {
  const url = process.env.APP_URL?.replace(/\/$/, '');
  if (!url) throw new InputError('APP_URL is not configured.');
  return url;
}

function assertBillingManager(ctx: WorkspaceContext) {
  if (!hasRole(ctx.role, 'ADMIN')) throw new ForbiddenError('Only an Owner or Admin can manage billing.');
}

async function ensureCustomer(ctx: WorkspaceContext) {
  if (ctx.workspace.stripeCustomerId) return ctx.workspace.stripeCustomerId;
  const contact = await getUserContact(ctx.userId);
  const customer = await getStripe().customers.create(
    {
      name: ctx.workspace.name,
      email: contact.email ?? undefined,
      metadata: { workspaceId: ctx.workspace.id },
    },
    // A retried click must not create a second customer for the workspace.
    { idempotencyKey: `customer-${ctx.workspace.id}` }
  );
  await db.workspace.update({ where: { id: ctx.workspace.id }, data: { stripeCustomerId: customer.id } });
  return customer.id;
}

export async function createCheckoutSession(ctx: WorkspaceContext, planId: string) {
  assertBillingManager(ctx);
  if (!PAID_PLANS.includes(planId as PlanId)) throw new InputError('Unknown plan.');
  const price = stripePriceId(planId as PlanId);
  if (!price) throw new InputError('Billing is not configured yet.');

  if (ctx.workspace.stripeSubscriptionId && ctx.workspace.planStatus && ctx.workspace.planStatus !== 'canceled') {
    // Plan changes on an existing subscription go through the billing portal.
    return createPortalSession(ctx);
  }

  const base = appUrl();
  const session = await getStripe().checkout.sessions.create({
    mode: 'subscription',
    customer: await ensureCustomer(ctx),
    client_reference_id: ctx.workspace.id,
    line_items: [{ price, quantity: 1 }],
    allow_promotion_codes: true,
    subscription_data: { metadata: { workspaceId: ctx.workspace.id } },
    metadata: { workspaceId: ctx.workspace.id },
    success_url: `${base}/w/${ctx.workspace.slug}/settings?billing=success`,
    cancel_url: `${base}/w/${ctx.workspace.slug}/settings?billing=cancelled`,
  });
  if (!session.url) throw new Error('Stripe did not return a checkout URL.');
  return session.url;
}

export async function createPortalSession(ctx: WorkspaceContext) {
  assertBillingManager(ctx);
  if (!ctx.workspace.stripeCustomerId) throw new InputError('This workspace has no billing account yet. Choose a plan first.');
  const session = await getStripe().billingPortal.sessions.create({
    customer: ctx.workspace.stripeCustomerId,
    return_url: `${appUrl()}/w/${ctx.workspace.slug}/settings`,
  });
  return session.url;
}

// ── Webhooks ──────────────────────────────────────────────────────────────
export function constructStripeEvent(rawBody: string, signature: string | null) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new Error('STRIPE_WEBHOOK_SECRET is not configured.');
  if (!signature) throw new Error('Missing Stripe-Signature header.');
  return getStripe().webhooks.constructEvent(rawBody, signature, secret);
}

const id = (value: string | { id: string } | null | undefined) => (typeof value === 'string' ? value : value?.id ?? null);

async function findWorkspaceForSubscription(subscription: Stripe.Subscription) {
  const metadataId = subscription.metadata?.workspaceId;
  if (metadataId) {
    const byMetadata = await db.workspace.findUnique({ where: { id: metadataId } });
    if (byMetadata) return byMetadata;
  }
  const bySubscription = await db.workspace.findUnique({ where: { stripeSubscriptionId: subscription.id } });
  if (bySubscription) return bySubscription;
  const customerId = id(subscription.customer);
  return customerId ? db.workspace.findUnique({ where: { stripeCustomerId: customerId } }) : null;
}

async function applySubscription(subscription: Stripe.Subscription, deleted: boolean) {
  const workspace = await findWorkspaceForSubscription(subscription);
  if (!workspace) {
    logger.warn('Stripe subscription for unknown workspace', { subscriptionId: subscription.id });
    return;
  }

  const item = subscription.items.data[0];
  const plan = deleted ? 'free' : planForPriceId(item?.price?.id) ?? workspace.plan;
  const status = deleted ? 'canceled' : subscription.status;
  const renewsAt = !deleted && item?.current_period_end ? new Date(item.current_period_end * 1000) : null;

  await db.$transaction(async (tx) => {
    await tx.workspace.update({
      where: { id: workspace.id },
      data: {
        plan,
        planStatus: status,
        planRenewsAt: renewsAt,
        stripeSubscriptionId: deleted ? null : subscription.id,
        stripeCustomerId: id(subscription.customer) ?? workspace.stripeCustomerId,
      },
    });
    if (plan !== workspace.plan || status !== workspace.planStatus) {
      await recordAudit(
        {
          workspaceId: workspace.id,
          actorId: 'system:stripe',
          action: 'billing.plan_changed',
          targetType: 'workspace',
          targetId: workspace.id,
          meta: { from: { plan: workspace.plan, status: workspace.planStatus }, to: { plan, status } },
        },
        tx
      );
    }
  });
}

/**
 * Applies a verified Stripe event. Idempotent: replaying an event writes the
 * same state. Plan changes come from subscription events (which carry the
 * workspace id in metadata), so their order relative to checkout events
 * doesn't matter.
 */
export async function handleStripeEvent(event: Stripe.Event) {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      const workspaceId = session.client_reference_id ?? session.metadata?.workspaceId;
      if (!workspaceId) return;
      await db.workspace.updateMany({
        where: { id: workspaceId },
        data: {
          stripeCustomerId: id(session.customer) ?? undefined,
          stripeSubscriptionId: id(session.subscription) ?? undefined,
        },
      });
      return;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
      await applySubscription(event.data.object, false);
      return;
    case 'customer.subscription.deleted':
      await applySubscription(event.data.object, true);
      return;
    default:
      return;
  }
}
