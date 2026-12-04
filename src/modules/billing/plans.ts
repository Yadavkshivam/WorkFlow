// Plan catalogue. Prices are shown on the pricing page; the Stripe price ids
// come from STRIPE_PRICE_STARTER / STRIPE_PRICE_GROWTH.
export type PlanId = 'free' | 'starter' | 'growth';
export type QuotaKind = 'invoices' | 'leads' | 'aiCalls';

export type Plan = {
  id: PlanId;
  name: string;
  priceMonthlyUsd: number;
  limits: Record<QuotaKind, number> & { seats: number };
  blurb: string;
};

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    name: 'Free',
    priceMonthlyUsd: 0,
    limits: { invoices: 25, leads: 50, aiCalls: 200, seats: 2 },
    blurb: 'Try both modules with a small team.',
  },
  starter: {
    id: 'starter',
    name: 'Starter',
    priceMonthlyUsd: 29,
    limits: { invoices: 300, leads: 500, aiCalls: 2000, seats: 5 },
    blurb: 'For small businesses processing invoices every week.',
  },
  growth: {
    id: 'growth',
    name: 'Growth',
    priceMonthlyUsd: 79,
    limits: { invoices: 1500, leads: 2500, aiCalls: 10000, seats: 15 },
    blurb: 'For finance teams, agencies and bookkeeping firms.',
  },
};

export const PAID_PLANS: PlanId[] = ['starter', 'growth'];

export const QUOTA_LABELS: Record<QuotaKind, string> = {
  invoices: 'invoices',
  leads: 'leads',
  aiCalls: 'AI actions',
};

// Subscription states that keep paid limits. past_due keeps access while
// Stripe retries the card; anything else falls back to Free.
const ACTIVE_STATUSES = new Set(['active', 'trialing', 'past_due']);

export function effectivePlan(workspace: { plan: string; planStatus: string | null }): Plan {
  const id = workspace.plan as PlanId;
  if (id in PLANS && id !== 'free' && workspace.planStatus && ACTIVE_STATUSES.has(workspace.planStatus)) {
    return PLANS[id];
  }
  return PLANS.free;
}

export function stripePriceId(planId: PlanId) {
  if (planId === 'starter') return process.env.STRIPE_PRICE_STARTER || null;
  if (planId === 'growth') return process.env.STRIPE_PRICE_GROWTH || null;
  return null;
}

export function planForPriceId(priceId: string | null | undefined): PlanId | null {
  if (!priceId) return null;
  if (priceId === process.env.STRIPE_PRICE_STARTER) return 'starter';
  if (priceId === process.env.STRIPE_PRICE_GROWTH) return 'growth';
  return null;
}
