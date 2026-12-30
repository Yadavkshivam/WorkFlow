/**
 * @jest-environment node
 *
 * Day 5: lead capture, qualification, pipeline, drafts and reminders against a
 * real Postgres, with the mock AI provider.
 *   TEST_DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx jest --runInBand leads.integration
 */
type MockSession = { userId: string | null; orgId: string | null; orgRole: string | null; orgSlug: string | null };
let mockSession: MockSession = { userId: null, orgId: null, orgRole: null, orgSlug: null };

jest.mock('server-only', () => ({}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn(), unstable_noStore: jest.fn() }));
jest.mock('@trigger.dev/sdk/v3', () => ({ tasks: { trigger: jest.fn() } }));
jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn(async () => mockSession),
  clerkClient: jest.fn(async () => ({
    organizations: { getOrganization: async () => ({ name: 'Acme Ltd' }) },
    // No email address: reminders are recorded without sending mail.
    users: { getUser: async () => ({ firstName: 'Test', lastName: 'User', username: null, primaryEmailAddress: null }) },
  })),
}));

import { db } from '@/lib/db';
import { settleBackgroundJobs } from '@/test-utils/settle';
import { getActiveWorkspace } from '@/lib/auth/workspace';
import {
  addLeadNoteAction,
  approveDraftAction,
  closeReminderAction,
  createLeadAction,
  createLeadSourceAction,
  generateDraftAction,
  markDraftSentAction,
  moveLeadStageAction,
  rejectDraftAction,
  rotateWebhookSecretAction,
  scheduleReminderAction,
  setLeadSourceActiveAction,
  updateDraftAction,
  updateLeadAction,
} from '@/actions/leads';
import { POST as submitForm } from '@/app/api/public/forms/[publicId]/route';
import { POST as submitWebhook } from '@/app/api/public/leads/[publicId]/route';
import { GET as runCron } from '@/app/api/cron/reminders/route';
import { processDueReminders } from '@/modules/leads/reminders';
import { signWebhook } from '@/modules/leads/webhook-signature';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL) ? describe : describe.skip;

const asAlice = () => (mockSession = { userId: 'user_alice', orgId: null, orgRole: null, orgSlug: null });
const asBob = () => (mockSession = { userId: 'user_bob', orgId: null, orgRole: null, orgSlug: null });
const ACME = { orgId: 'org_acme', orgSlug: 'acme' };
const asMember = () => (mockSession = { userId: 'user_erin', orgId: ACME.orgId, orgRole: 'org:member', orgSlug: ACME.orgSlug });
const asViewer = () => (mockSession = { userId: 'user_frank', orgId: ACME.orgId, orgRole: 'org:viewer', orgSlug: ACME.orgSlug });

const params = <T,>(value: T) => ({ params: Promise.resolve(value) });
const formRequest = (publicId: string, body: unknown, ip = '203.0.113.1') =>
  submitForm(new Request(`http://localhost/api/public/forms/${publicId}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) }), params({ publicId }));

function webhookRequest(publicId: string, secret: string, body: unknown, options: { timestamp?: number; tamper?: boolean } = {}) {
  const raw = JSON.stringify(body);
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
  const signature = signWebhook(secret, timestamp, options.tamper ? `${raw} ` : raw);
  return submitWebhook(
    new Request(`http://localhost/api/public/leads/${publicId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-nextflow-timestamp': String(timestamp), 'x-nextflow-signature': signature },
      body: raw,
    }),
    params({ publicId })
  );
}

async function waitForQualification(leadId: string) {
  for (let i = 0; i < 100; i += 1) {
    const lead = await db.lead.findUniqueOrThrow({ where: { id: leadId } });
    if (lead.qualificationStatus !== 'PENDING') return lead;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('qualification did not finish');
}

const ok = <T,>(result: { ok: boolean; data?: T; error?: string }) => {
  if (!result.ok) throw new Error(`Action failed: ${result.error}`);
  return result.data as T;
};

describeDb('lead follow-up', () => {
  let leadId: string;
  let formPublicId: string;
  let webhookPublicId: string;
  let webhookSecret: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.AI_PROVIDER = 'mock';
    delete process.env.TRIGGER_PROJECT_REF;
    delete process.env.RESEND_API_KEY;
    await db.$executeRawUnsafe(
      'TRUNCATE "Reminder", "FollowUpDraft", "LeadEvent", "Lead", "LeadSource", "AuditLog", "Usage", "Member", "Workspace" CASCADE'
    );
  });

  afterAll(async () => {
    delete process.env.AI_PROVIDER;
    delete process.env.CRON_SECRET;
    await settleBackgroundJobs();
    await db.$disconnect();
  });

  it('creates a lead by hand, qualifies it and de-duplicates by email', async () => {
    asAlice();
    const created = ok(await createLeadAction({ name: 'Asha Rao', email: 'Asha@Example.com', company: 'Rao Traders', message: 'We need help automating supplier invoices for 3 entities.' }));
    expect(created.created).toBe(true);
    leadId = created.id;

    const lead = await waitForQualification(leadId);
    expect(lead).toEqual(expect.objectContaining({ qualificationStatus: 'DONE', label: 'HOT', score: 74, emailKey: 'asha@example.com', ownerId: 'user_alice' }));

    const again = ok(await createLeadAction({ name: 'Asha R', email: 'asha@example.com', phone: '+91 98765 43210' }));
    expect(again).toEqual({ id: leadId, created: false });
    const merged = await db.lead.findUniqueOrThrow({ where: { id: leadId } });
    expect(merged.phone).toBe('+91 98765 43210');
    expect(merged.name).toBe('Asha Rao');
    expect(await db.leadEvent.count({ where: { leadId, type: 'repeat_submission' } })).toBe(1);

    const { workspace } = await getActiveWorkspace();
    expect((await db.usage.findFirstOrThrow({ where: { workspaceId: workspace.id } })).leads).toBe(1);
  });

  it('accepts hosted form submissions, drops honeypot spam and rate-limits bursts', async () => {
    asAlice();
    const source = ok(await createLeadSourceAction({ kind: 'FORM', name: 'Website' }));
    formPublicId = source.publicId;
    expect(source.secret).toBeNull();

    const res = await formRequest(formPublicId, { name: 'Vikram', email: 'vikram@example.com', company: 'VK Labs' });
    expect(res.status).toBe(200);
    const lead = await db.lead.findFirstOrThrow({ where: { emailKey: 'vikram@example.com' } });
    expect(lead).toEqual(expect.objectContaining({ source: 'form', sourceId: source.id, ownerId: null }));

    expect((await formRequest(formPublicId, { name: 'Bot', email: 'bot@spam.test', website: 'http://spam' })).status).toBe(200);
    expect(await db.lead.count({ where: { emailKey: 'bot@spam.test' } })).toBe(0);

    expect((await formRequest(formPublicId, { name: 'X', email: 'nope' })).status).toBe(422);
    expect((await formRequest('doesnotexist123', { name: 'X' })).status).toBe(404);

    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await formRequest(formPublicId, { name: `Burst ${i}` }, '198.51.100.9')).status);
    expect(statuses.slice(0, 10).every((status) => status === 200)).toBe(true);
    expect(statuses[10]).toBe(429);

    ok(await setLeadSourceActiveAction(source.id, false));
    expect((await formRequest(formPublicId, { name: 'Late' }, '192.0.2.50')).status).toBe(404);
  });

  it('verifies webhook signatures and treats retries with the same external_id as one lead', async () => {
    asAlice();
    const source = ok(await createLeadSourceAction({ kind: 'WEBHOOK', name: 'CRM' }));
    webhookPublicId = source.publicId;
    webhookSecret = source.secret!;
    expect(webhookSecret).toMatch(/^whsec_/);
    const stored = await db.leadSource.findUniqueOrThrow({ where: { id: source.id } });
    expect(stored.secretCiphertext).not.toContain(webhookSecret);

    const payload = { external_id: 'crm-42', name: 'Meera Iyer', email: 'meera@example.com', message: 'Pricing for 500 invoices/month?' };
    const first = await webhookRequest(webhookPublicId, webhookSecret, payload);
    expect(first.status).toBe(201);
    const { id } = await first.json();

    const retry = await webhookRequest(webhookPublicId, webhookSecret, payload);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ id, created: false, deduplicated: 'external_id' });

    expect((await webhookRequest(webhookPublicId, webhookSecret, payload, { tamper: true })).status).toBe(401);
    expect((await webhookRequest(webhookPublicId, 'whsec_wrong', payload)).status).toBe(401);
    expect((await webhookRequest(webhookPublicId, webhookSecret, payload, { timestamp: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(401);
    expect((await webhookRequest(webhookPublicId, webhookSecret, { name: '' })).status).toBe(422);

    const rotated = ok(await rotateWebhookSecretAction(source.id));
    expect((await webhookRequest(webhookPublicId, webhookSecret, { ...payload, external_id: 'crm-43', email: 'x@example.com' })).status).toBe(401);
    expect((await webhookRequest(webhookPublicId, rotated.secret, { ...payload, external_id: 'crm-43', email: 'x@example.com' })).status).toBe(201);
  });

  it('only lets an approved draft be marked as sent, which moves the lead to Contacted', async () => {
    asAlice();
    const { id: draftId } = ok(await generateDraftAction(leadId));
    let draft = await db.followUpDraft.findUniqueOrThrow({ where: { id: draftId } });
    expect(draft).toEqual(expect.objectContaining({ status: 'DRAFT', model: 'mock' }));
    expect(draft.body).toContain('Hi Asha');

    expect(await markDraftSentAction(draftId)).toEqual({ ok: false, error: 'Only an approved draft can be marked as sent.' });

    ok(await updateDraftAction(draftId, { version: draft.version, subject: 'Quick question about your invoices', body: 'Hi Asha, edited body.' }));
    expect(await approveDraftAction(draftId, draft.version)).toEqual({ ok: false, error: expect.stringContaining('changed or was already decided') });
    draft = await db.followUpDraft.findUniqueOrThrow({ where: { id: draftId } });
    ok(await approveDraftAction(draftId, draft.version));
    expect(await updateDraftAction(draftId, { version: draft.version + 1, subject: 'x', body: 'y' })).toEqual({ ok: false, error: expect.stringContaining('no longer editable') });

    ok(await markDraftSentAction(draftId));
    const lead = await db.lead.findUniqueOrThrow({ where: { id: leadId } });
    expect(lead.stage).toBe('CONTACTED');
    expect(lead.lastContactAt).not.toBeNull();

    const { id: second } = ok(await generateDraftAction(leadId));
    const secondDraft = await db.followUpDraft.findUniqueOrThrow({ where: { id: second } });
    ok(await rejectDraftAction(second, secondDraft.version));
    expect(await markDraftSentAction(second)).toEqual({ ok: false, error: 'Only an approved draft can be marked as sent.' });
  });

  it('moves stages, adds notes and validates edits', async () => {
    asAlice();
    ok(await moveLeadStageAction(leadId, 'PROPOSAL'));
    expect(await moveLeadStageAction(leadId, 'MAYBE')).toEqual({ ok: false, error: 'Unknown stage.' });
    ok(await addLeadNoteAction(leadId, 'Prefers WhatsApp after 6pm'));
    expect(await addLeadNoteAction(leadId, '   ')).toEqual({ ok: false, error: 'The note is empty.' });

    expect(await updateLeadAction(leadId, { name: 'Asha Rao', email: 'vikram@example.com' })).toEqual({ ok: false, error: 'Another lead in this workspace already has this email.' });
    expect(await updateLeadAction(leadId, { name: 'Asha Rao', ownerId: 'user_bob' })).toEqual({ ok: false, error: 'The owner must be a member of this workspace.' });

    const types = (await db.leadEvent.findMany({ where: { leadId }, orderBy: { createdAt: 'asc' } })).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['created', 'qualified', 'repeat_submission', 'draft_created', 'draft_approved', 'follow_up_sent', 'stage_changed', 'note']));
  });

  it('schedules reminders, fires each due one exactly once, and keeps the next follow-up date current', async () => {
    asAlice();
    expect(await scheduleReminderAction(leadId, { dueAt: new Date(Date.now() - 3_600_000).toISOString() })).toEqual({ ok: false, error: 'Pick a time in the future.' });

    const inTwoDays = new Date(Date.now() + 2 * 86_400_000);
    ok(await scheduleReminderAction(leadId, { dueAt: inTwoDays.toISOString(), note: 'Send proposal' }));
    ok(await scheduleReminderAction(leadId, { dueAt: new Date(Date.now() + 5 * 86_400_000).toISOString() }));
    expect((await db.lead.findUniqueOrThrow({ where: { id: leadId } })).nextFollowUpAt?.toISOString()).toBe(inTwoDays.toISOString());

    // Make the first one due now.
    const first = await db.reminder.findFirstOrThrow({ where: { leadId, note: 'Send proposal' } });
    await db.reminder.update({ where: { id: first.id }, data: { dueAt: new Date(Date.now() - 1000) } });

    const [run1, run2] = await Promise.all([processDueReminders(), processDueReminders()]);
    expect(run1.sent + run2.sent).toBe(1);
    expect((await db.reminder.findUniqueOrThrow({ where: { id: first.id } })).status).toBe('SENT');
    expect(await db.leadEvent.count({ where: { leadId, type: 'reminder_sent' } })).toBe(1);

    expect(await closeReminderAction(first.id, 'CANCELLED')).toEqual({ ok: false, error: 'This reminder already fired or was closed.' });
    ok(await closeReminderAction(first.id, 'DONE'));

    const second = await db.reminder.findFirstOrThrow({ where: { leadId, status: 'SCHEDULED' } });
    ok(await closeReminderAction(second.id, 'CANCELLED'));
    expect((await db.lead.findUniqueOrThrow({ where: { id: leadId } })).nextFollowUpAt).toBeNull();
  });

  it('protects the cron endpoint with CRON_SECRET', async () => {
    process.env.CRON_SECRET = 'cron-test-secret';
    expect((await runCron(new Request('http://localhost/api/cron/reminders'))).status).toBe(401);
    const res = await runCron(new Request('http://localhost/api/cron/reminders', { headers: { authorization: 'Bearer cron-test-secret' } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(expect.objectContaining({ due: 0, sent: 0 }));
  });

  it('keeps leads, drafts, reminders and sources closed to other workspaces', async () => {
    asAlice();
    const draft = await db.followUpDraft.findFirstOrThrow({ where: { leadId } });
    const source = await db.leadSource.findFirstOrThrow({ where: { kind: 'WEBHOOK' } });

    asBob();
    expect(await moveLeadStageAction(leadId, 'LOST')).toEqual({ ok: false, error: 'Lead not found.' });
    expect(await updateLeadAction(leadId, { name: 'Hijack' })).toEqual({ ok: false, error: 'Lead not found.' });
    expect(await addLeadNoteAction(leadId, 'hi')).toEqual({ ok: false, error: 'Lead not found.' });
    expect(await generateDraftAction(leadId)).toEqual({ ok: false, error: 'Lead not found.' });
    expect(await approveDraftAction(draft.id, draft.version)).toEqual({ ok: false, error: 'Draft not found.' });
    expect(await scheduleReminderAction(leadId, { dueAt: new Date(Date.now() + 86_400_000).toISOString() })).toEqual({ ok: false, error: 'Lead not found.' });
    expect(await rotateWebhookSecretAction(source.id)).toEqual({ ok: false, error: 'Webhook source not found.' });
    expect(await setLeadSourceActiveAction(source.id, false)).toEqual({ ok: false, error: 'Lead source not found.' });

    // Bob's own lead with the same email is separate from Alice's.
    expect(ok(await createLeadAction({ name: 'Asha', email: 'asha@example.com' })).created).toBe(true);
    expect((await db.lead.findUniqueOrThrow({ where: { id: leadId } })).stage).toBe('PROPOSAL');
  });

  it('applies roles: viewers read only, sources need an Admin', async () => {
    asViewer();
    expect(await createLeadAction({ name: 'Nope' })).toEqual({ ok: false, error: 'Requires OPERATOR role or higher' });
    asMember();
    expect(await createLeadSourceAction({ kind: 'FORM', name: 'x' })).toEqual({ ok: false, error: 'Requires ADMIN role or higher' });
    expect(ok(await createLeadAction({ name: 'Team lead' })).created).toBe(true);
  });
});
