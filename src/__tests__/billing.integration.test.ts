/**
 * @jest-environment node
 *
 * Day 6: plan limits and Stripe plan sync against a real Postgres. Stripe is
 * not called: webhook events are signed locally with the test secret.
 *   TEST_DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx jest --runInBand billing
 */
type MockSession = { userId: string | null; orgId: string | null; orgRole: string | null; orgSlug: string | null };
let mockSession: MockSession = { userId: null, orgId: null, orgRole: null, orgSlug: null };

jest.mock('server-only', () => ({}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn(), unstable_noStore: jest.fn() }));
jest.mock('@trigger.dev/sdk/v3', () => ({ tasks: { trigger: jest.fn() } }));
jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn(async () => mockSession),
  clerkClient: jest.fn(async () => ({ organizations: { getOrganization: async () => ({ name: 'Acme Ltd' }) } })),
}));

// Stripe isn't called: the webhook handler re-reads each subscription, and
// this stand-in answers from what the test says Stripe currently holds.
const mockLiveSubscriptions = new Map<string, object>();
jest.mock('stripe', () => {
  const Actual = jest.requireActual('stripe');
  const RealStripe = Actual.default ?? Actual;
  class TestStripe extends RealStripe {
    constructor(key: string) {
      super(key);
      this.subscriptions.retrieve = async (subscriptionId: string) => {
        const live = mockLiveSubscriptions.get(subscriptionId);
        if (!live) throw new RealStripe.errors.StripeInvalidRequestError({ message: 'No such subscription', code: 'resource_missing' });
        return live;
      };
    }
  }
  return { __esModule: true, default: TestStripe };
});

import Stripe from 'stripe';
import { db } from '@/lib/db';
import { settleBackgroundJobs } from '@/test-utils/settle';
import { getActiveWorkspace } from '@/lib/auth/workspace';
import { currentPeriod } from '@/lib/usage';
import { createLeadAction, createLeadSourceAction, generateDraftAction } from '@/actions/leads';
import { openBillingPortalAction, startCheckoutAction } from '@/actions/billing';
import { POST as createSlots } from '@/app/api/invoices/uploads/route';
import { POST as submitForm } from '@/app/api/public/forms/[publicId]/route';
import { POST as submitWebhook } from '@/app/api/public/leads/[publicId]/route';
import { POST as stripeWebhook } from '@/app/api/webhooks/stripe/route';
import { signWebhook } from '@/modules/leads/webhook-signature';
import { effectivePlan } from '@/modules/billing/plans';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL) ? describe : describe.skip;

const asAlice = () => (mockSession = { userId: 'user_alice', orgId: null, orgRole: null, orgSlug: null });
const asMember = () => (mockSession = { userId: 'user_erin', orgId: 'org_acme', orgRole: 'org:member', orgSlug: 'acme' });

const WEBHOOK_SECRET = 'whsec_billing_test';
const stripe = new Stripe('sk_test_dummy');

async function setUsage(workspaceId: string, values: { invoices?: number; leads?: number; aiCalls?: number }) {
  const period = currentPeriod();
  await db.usage.upsert({ where: { workspaceId_period: { workspaceId, period } }, create: { workspaceId, period, ...values }, update: values });
}

function signedStripeRequest(event: object, secret = WEBHOOK_SECRET) {
  // By default Stripe's current state is what the event carries.
  const subscription = (event as { data?: { object?: { id?: string } } }).data?.object;
  if (subscription?.id) mockLiveSubscriptions.set(subscription.id, subscription);
  return signedStaleStripeRequest(event, secret);
}

/** Delivers an event without changing what Stripe currently holds (a late retry). */
function signedStaleStripeRequest(event: object, secret = WEBHOOK_SECRET) {
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
  return new Request('http://localhost/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': header }, body: payload });
}

const subscriptionEvent = (type: string, workspaceId: string, overrides: Record<string, unknown> = {}) => ({
  id: `evt_${Math.random().toString(36).slice(2)}`,
  object: 'event',
  type,
  data: {
    object: {
      id: 'sub_123',
      object: 'subscription',
      customer: 'cus_123',
      status: 'active',
      metadata: { workspaceId },
      items: { object: 'list', data: [{ id: 'si_1', price: { id: 'price_starter' }, current_period_end: 1893456000 }] },
      ...overrides,
    },
  },
});

describeDb('plans, limits and billing', () => {
  let workspaceId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.AI_PROVIDER = 'mock';
    process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.STRIPE_PRICE_STARTER = 'price_starter';
    process.env.STRIPE_PRICE_GROWTH = 'price_growth';
    delete process.env.TRIGGER_PROJECT_REF;
    await db.$executeRawUnsafe('TRUNCATE "Reminder", "FollowUpDraft", "LeadEvent", "Lead", "LeadSource", "Document", "AuditLog", "Usage", "Member", "Workspace" CASCADE');
    asAlice();
    workspaceId = (await getActiveWorkspace()).workspace.id;
  });

  afterAll(async () => {
    for (const key of ['AI_PROVIDER', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRICE_STARTER', 'STRIPE_PRICE_GROWTH']) delete process.env[key];
    await settleBackgroundJobs();
    await db.$disconnect();
  });

  it('only gives paid limits to active subscriptions', () => {
    expect(effectivePlan({ plan: 'starter', planStatus: 'active' }).id).toBe('starter');
    expect(effectivePlan({ plan: 'growth', planStatus: 'past_due' }).id).toBe('growth');
    expect(effectivePlan({ plan: 'growth', planStatus: 'canceled' }).id).toBe('free');
    expect(effectivePlan({ plan: 'starter', planStatus: null }).id).toBe('free');
  });

  it('stops invoice uploads at the monthly limit', async () => {
    asAlice();
    await setUsage(workspaceId, { invoices: 24 });
    const res = await createSlots(
      new Request('http://localhost/api/invoices/uploads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: [{ name: 'a.pdf', size: 10, type: 'application/pdf' }, { name: 'b.pdf', size: 10, type: 'application/pdf' }] }),
      })
    );
    const { slots } = await res.json();
    expect(slots[0].ok).toBe(true);
    expect(slots[1]).toEqual({ name: 'b.pdf', ok: false, error: expect.stringContaining('Monthly invoice limit reached') });
  });

  it('stops new leads at the limit on every channel, but still merges repeats', async () => {
    asAlice();
    await setUsage(workspaceId, { leads: 49 });
    const first = await createLeadAction({ name: 'Last one', email: 'last@example.com' });
    expect(first.ok).toBe(true);

    expect(await createLeadAction({ name: 'Over', email: 'over@example.com' })).toEqual({ ok: false, error: expect.stringContaining('Free plan includes 50 leads a month') });
    // A repeat of an existing lead doesn't count against the limit.
    expect(await createLeadAction({ name: 'Last one again', email: 'last@example.com' })).toEqual({ ok: true, data: expect.objectContaining({ created: false }) });

    const form = await createLeadSourceAction({ kind: 'FORM', name: 'Site' });
    const hook = await createLeadSourceAction({ kind: 'WEBHOOK', name: 'CRM' });
    if (!form.ok || !hook.ok) throw new Error('source setup failed');

    const formRes = await submitForm(
      new Request('http://localhost', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.77' }, body: JSON.stringify({ name: 'Visitor', email: 'v@example.com' }) }),
      { params: Promise.resolve({ publicId: form.data!.publicId }) }
    );
    expect(formRes.status).toBe(503);
    expect(JSON.stringify(await formRes.json())).not.toContain('plan');

    const body = JSON.stringify({ name: 'From CRM', external_id: 'x-1' });
    const ts = Math.floor(Date.now() / 1000);
    const hookRes = await submitWebhook(
      new Request('http://localhost', { method: 'POST', headers: { 'x-nextflow-timestamp': String(ts), 'x-nextflow-signature': signWebhook(hook.data!.secret!, ts, body) }, body }),
      { params: Promise.resolve({ publicId: hook.data!.publicId }) }
    );
    expect(hookRes.status).toBe(402);
  });

  it('stops AI actions at the limit with a clear message', async () => {
    asAlice();
    const lead = await db.lead.findFirstOrThrow({ where: { workspaceId } });
    await setUsage(workspaceId, { aiCalls: 200 });
    expect(await generateDraftAction(lead.id)).toEqual({ ok: false, error: expect.stringContaining('200 AI actions a month') });
  });

  it('syncs the plan from signed Stripe subscription events, in any order, idempotently', async () => {
    asAlice();
    expect((await stripeWebhook(signedStripeRequest(subscriptionEvent('customer.subscription.created', workspaceId), 'whsec_wrong'))).status).toBe(400);
    expect((await stripeWebhook(new Request('http://localhost', { method: 'POST', body: '{}' }))).status).toBe(400);

    // Subscription event first (before checkout completes): found via metadata.
    const created = subscriptionEvent('customer.subscription.created', workspaceId);
    expect((await stripeWebhook(signedStripeRequest(created))).status).toBe(200);
    let ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    expect(ws).toEqual(expect.objectContaining({ plan: 'starter', planStatus: 'active', stripeSubscriptionId: 'sub_123', stripeCustomerId: 'cus_123' }));
    expect(ws.planRenewsAt?.toISOString()).toBe('2030-01-01T00:00:00.000Z');

    // Replaying the same event changes nothing and logs no second plan change.
    await stripeWebhook(signedStripeRequest(created));
    expect(await db.auditLog.count({ where: { workspaceId, action: 'billing.plan_changed' } })).toBe(1);

    // Upgrade, then past_due keeps paid limits, then cancellation drops to Free.
    await stripeWebhook(signedStripeRequest(subscriptionEvent('customer.subscription.updated', workspaceId, { items: { object: 'list', data: [{ id: 'si_1', price: { id: 'price_growth' }, current_period_end: 1893456000 }] } })));
    expect((await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })).plan).toBe('growth');
    await setUsage(workspaceId, { leads: 60 });
    expect((await createLeadAction({ name: 'Now allowed', email: 'growth@example.com' })).ok).toBe(true);

    await stripeWebhook(signedStripeRequest(subscriptionEvent('customer.subscription.deleted', workspaceId, { status: 'canceled' })));
    ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    expect(ws).toEqual(expect.objectContaining({ plan: 'free', planStatus: 'canceled', stripeSubscriptionId: null }));
    expect(await createLeadAction({ name: 'Back to free', email: 'free@example.com' })).toEqual({ ok: false, error: expect.stringContaining('Free plan') });

    // A late retry of an old "active" update must not restore the paid plan.
    await stripeWebhook(signedStaleStripeRequest(subscriptionEvent('customer.subscription.updated', workspaceId)));
    ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    expect(ws).toEqual(expect.objectContaining({ plan: 'free', planStatus: 'canceled', stripeSubscriptionId: null }));
  });

  it('keeps a new subscription when the old one ends late', async () => {
    await stripeWebhook(signedStripeRequest(subscriptionEvent('customer.subscription.created', workspaceId, { id: 'sub_new' })));
    expect((await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })).stripeSubscriptionId).toBe('sub_new');

    await stripeWebhook(signedStripeRequest(subscriptionEvent('customer.subscription.deleted', workspaceId, { status: 'canceled' })));
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    expect(ws).toEqual(expect.objectContaining({ plan: 'starter', planStatus: 'active', stripeSubscriptionId: 'sub_new' }));

    // Back to Free for the tests that follow.
    await stripeWebhook(signedStripeRequest(subscriptionEvent('customer.subscription.deleted', workspaceId, { id: 'sub_new', status: 'canceled' })));
  });

  it('lets only Owners and Admins start checkout or open the portal', async () => {
    asMember();
    expect(await startCheckoutAction('starter')).toEqual({ ok: false, error: 'Requires ADMIN role or higher' });
    expect(await openBillingPortalAction()).toEqual({ ok: false, error: 'Requires ADMIN role or higher' });

    asAlice();
    expect(await startCheckoutAction('platinum')).toEqual({ ok: false, error: 'Unknown plan.' });
  });
});
