/**
 * @jest-environment node
 *
 * Reliability: Idempotency-Key on the signed lead webhook, and the retry +
 * dead-letter behaviour of in-process background jobs.
 */
type MockSession = { userId: string | null; orgId: string | null; orgRole: string | null; orgSlug: string | null };
let mockSession: MockSession = { userId: null, orgId: null, orgRole: null, orgSlug: null };

jest.mock('server-only', () => ({}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn(), unstable_noStore: jest.fn() }));
jest.mock('@trigger.dev/sdk/v3', () => ({ tasks: { trigger: jest.fn() } }));
jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn(async () => mockSession),
  clerkClient: jest.fn(async () => ({ organizations: { getOrganization: async () => ({ name: 'Org' }) } })),
}));

import { db } from '@/lib/db';
import { settleBackgroundJobs } from '@/test-utils/settle';
import { getActiveWorkspace } from '@/lib/auth/workspace';
import { createLeadSourceAction } from '@/actions/leads';
import { POST as submitWebhook } from '@/app/api/public/leads/[publicId]/route';
import { signWebhook } from '@/modules/leads/webhook-signature';
import { IN_PROGRESS_LEASE_MS, purgeExpiredIdempotencyKeys } from '@/lib/idempotency';
import { withRetries } from '@/lib/background';
import { resolveJobFailures } from '@/lib/jobs';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL) ? describe : describe.skip;
const asOwner = () => (mockSession = { userId: 'user_rel', orgId: 'org_rel', orgRole: 'org:admin', orgSlug: 'rel' });

function send(publicId: string, secret: string, body: unknown, idempotencyKey?: string) {
  const raw = JSON.stringify(body);
  const timestamp = Math.floor(Date.now() / 1000);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-nextflow-timestamp': String(timestamp),
    'x-nextflow-signature': signWebhook(secret, timestamp, raw),
  };
  if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey;
  return submitWebhook(new Request(`http://localhost/api/public/leads/${publicId}`, { method: 'POST', headers, body: raw }), {
    params: Promise.resolve({ publicId }),
  });
}

describeDb('reliability', () => {
  let publicId: string;
  let secret: string;
  let workspaceId: string;

  beforeAll(async () => {
    process.env.AI_PROVIDER = 'mock';
    delete process.env.TRIGGER_PROJECT_REF;
    await db.$executeRawUnsafe(
      'TRUNCATE "IdempotencyKey", "JobFailure", "LeadEvent", "Lead", "LeadSource", "AuditLog", "Usage", "Member", "Workspace" CASCADE',
    );
    asOwner();
    workspaceId = (await getActiveWorkspace()).workspace.id;
    const result = await createLeadSourceAction({ kind: 'WEBHOOK', name: 'CRM' });
    if (!result.ok) throw new Error(result.error);
    publicId = result.data!.publicId;
    secret = result.data!.secret!;
  });

  afterAll(async () => {
    await settleBackgroundJobs();
    await db.$disconnect();
  });

  it('replays the first response for a retried Idempotency-Key', async () => {
    const lead = { name: 'Ravi Kumar', email: 'ravi@example.com' };
    const first = await send(publicId, secret, lead, 'delivery-001');
    expect(first.status).toBe(201);
    const firstBody = await first.json();

    const retry = await send(publicId, secret, lead, 'delivery-001');
    expect(retry.status).toBe(201);
    expect(retry.headers.get('Idempotent-Replayed')).toBe('true');
    expect(await retry.json()).toEqual(firstBody);
    expect(await db.lead.count({ where: { workspaceId } })).toBe(1);
  });

  it('rejects a reused key with a different body, and malformed keys', async () => {
    const res = await send(publicId, secret, { name: 'Someone Else' }, 'delivery-001');
    expect(res.status).toBe(422);
    expect((await send(publicId, secret, { name: 'X' }, 'has space')).status).toBe(400);
  });

  it('lets a retry take over a key whose first request died, but not a live one', async () => {
    const lead = { name: 'Mei Lin', email: 'mei@example.com' };
    // Simulate a first request that claimed the key and was killed before answering.
    const { createHash } = await import('node:crypto');
    const source = await db.leadSource.findFirstOrThrow({ where: { publicId } });
    const claim = await db.idempotencyKey.create({
      data: {
        workspaceId,
        scope: `lead-webhook:${source.id}`,
        key: 'delivery-crashed',
        requestHash: createHash('sha256').update(JSON.stringify(lead)).digest('hex'),
        expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
      },
    });

    expect((await send(publicId, secret, lead, 'delivery-crashed')).status).toBe(409); // still within the lease

    await db.idempotencyKey.update({ where: { id: claim.id }, data: { createdAt: new Date(Date.now() - IN_PROGRESS_LEASE_MS - 1000) } });
    const retried = await send(publicId, secret, lead, 'delivery-crashed');
    expect(retried.status).toBe(201);
    expect(retried.headers.get('Idempotent-Replayed')).toBeNull();
    const replay = await send(publicId, secret, lead, 'delivery-crashed');
    expect(replay.headers.get('Idempotent-Replayed')).toBe('true');
    expect(await db.lead.count({ where: { workspaceId, email: 'mei@example.com' } })).toBe(1);
  });

  it('works without a key, and purges expired keys', async () => {
    expect((await send(publicId, secret, { name: 'No Key Lead' })).status).toBe(201);
    await db.idempotencyKey.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await purgeExpiredIdempotencyKeys()).toBe(2);
  });

  it('retries a failing job, then dead-letters it; a later success resolves it', async () => {
    let calls = 0;
    await withRetries(
      'test job',
      async () => {
        calls += 1;
        throw new Error('provider timeout');
      },
      { attempts: 3, backoffMs: 1, deadLetter: { job: 'qualify-lead', workspaceId, targetType: 'lead', targetId: 'lead_x' } },
    );
    expect(calls).toBe(3);
    const failure = await db.jobFailure.findFirstOrThrow({ where: { workspaceId, targetId: 'lead_x' } });
    expect(failure).toMatchObject({ job: 'qualify-lead', attempts: 3, error: 'provider timeout', resolvedAt: null });

    let flaky = 0;
    await withRetries('flaky job', async () => {
      flaky += 1;
      if (flaky < 2) throw new Error('blip');
    }, { attempts: 3, backoffMs: 1, deadLetter: { job: 'qualify-lead', workspaceId, targetId: 'lead_y' } });
    expect(await db.jobFailure.count({ where: { targetId: 'lead_y' } })).toBe(0);

    await resolveJobFailures(workspaceId, 'lead', 'lead_x');
    expect((await db.jobFailure.findUniqueOrThrow({ where: { id: failure.id } })).resolvedAt).not.toBeNull();
  });
});
