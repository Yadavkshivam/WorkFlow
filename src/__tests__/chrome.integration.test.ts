/**
 * @jest-environment node
 *
 * Connecting a Chrome extension: the one-time code, what a connection may do,
 * and everything that ends it, against a real Postgres.
 *   TEST_DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx jest --runInBand chrome.integration
 */
type MockSession = { userId: string | null; orgId: string | null; orgRole: string | null; orgSlug: string | null; sessionClaims?: { iat: number } };
let mockSession: MockSession = { userId: null, orgId: null, orgRole: null, orgSlug: null };
let mockEvent: unknown = null;

jest.mock('server-only', () => ({}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn(), unstable_noStore: jest.fn() }));
jest.mock('next/navigation', () => ({
  redirect: jest.fn((url: string) => {
    throw Object.assign(new Error('redirect'), { url });
  }),
}));
jest.mock('@trigger.dev/sdk/v3', () => ({ tasks: { trigger: jest.fn() } }));
jest.mock('@clerk/nextjs/webhooks', () => ({ verifyWebhook: jest.fn(async () => mockEvent) }));
jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn(async () => mockSession),
  clerkClient: jest.fn(async () => ({
    organizations: { getOrganization: async () => ({ name: 'Acme Ltd' }) },
    users: {
      getUser: async (id: string) => ({ id, primaryEmailAddress: { emailAddress: `${id}@example.com` } }),
      getUserList: async ({ userId }: { userId: string[] }) => ({ data: userId.map((id) => ({ id, primaryEmailAddress: { emailAddress: `${id}@example.com` } })) }),
    },
  })),
}));

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { db } from '@/lib/db';
import { getActiveWorkspace } from '@/lib/auth/workspace';
import { purgeOldMembershipChanges } from '@/lib/auth/membership';
import { IN_PROGRESS_LEASE_MS } from '@/lib/idempotency';
import { addApiKey, createWorkflowFromTemplate, loadApiKeys, publishWorkflowApp, removeApiKey, unpublishWorkflowApp } from '@/actions/apps';
import { connectChrome, loadChromes, removeChrome } from '@/actions/chrome';
import { MAX_CHROMES_PER_PERSON, parseConnectRequest, purgeExpiredConnectCodes } from '@/modules/apps/chrome';
import { deleteWorkspace } from '@/modules/workspace/lifecycle';
import { POST as tokenRoute } from '@/app/api/public/extension/token/route';
import { POST as disconnectRoute } from '@/app/api/public/extension/disconnect/route';
import { GET as publicApps } from '@/app/api/public/apps/route';
import { POST as publicRun } from '@/app/api/public/apps/[appSlug]/runs/route';
import { GET as publicStatus } from '@/app/api/public/apps/runs/[runId]/route';
import { POST as mcp } from '@/app/api/public/mcp/route';
import { POST as clerkWebhook } from '@/app/api/webhooks/clerk/route';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL) ? describe : describe.skip;

const personal = (userId: string) => () => void (mockSession = { userId, orgId: null, orgRole: null, orgSlug: null });
const inTeam = (userId: string, orgRole: string) => () => void (mockSession = { userId, orgId: 'org_chrome', orgRole, orgSlug: 'chrome-team' });
const asAlice = personal('user_alice');
const asBob = personal('user_bob');
const asAdmin = inTeam('user_admin', 'org:admin');
const asErin = inTeam('user_erin', 'org:member');

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const OTHER_ID = 'ponmlkjihgfedcbaponmlkjihgfedcba';
const s256 = (text: string) => createHash('sha256').update(text).digest('base64url');
const newRequest = (verifier = randomBytes(32).toString('base64url')) => ({
  verifier,
  fields: { client_id: ID, redirect_uri: `https://${ID}.chromiumapp.org/`, state: randomBytes(16).toString('base64url'), code_challenge: s256(verifier) },
});

/** Presses Connect as the signed-in person. Returns where the browser goes, or the message. */
async function pressConnect(fields: Record<string, string>, workspaceId?: string) {
  const form = new FormData();
  const shown = { ...fields, workspace_id: workspaceId ?? (await getActiveWorkspace()).workspace.id };
  for (const [name, value] of Object.entries(shown)) form.set(name, value);
  try {
    return (await connectChrome(null, form)).error;
  } catch (error) {
    return (error as { url: string }).url;
  }
}
let ip = 0; // attempts are limited per address
const exchange = (body: unknown, from = `10.0.0.${++ip}`) =>
  tokenRoute(new Request('http://localhost/api/public/extension/token', { method: 'POST', headers: { 'x-forwarded-for': from }, body: JSON.stringify(body) }));
async function connect(device = 'Chrome on Windows') {
  const { verifier, fields } = newRequest();
  const url = new URL(await pressConnect(fields));
  const response = await exchange({ code: url.searchParams.get('code'), verifier, device });
  expect(response.status).toBe(200);
  return (await response.json()) as { key: string; workspace: string; account: string };
}

const params = <T,>(value: T) => ({ params: Promise.resolve(value) });
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });
const listApps = (key: string) => publicApps(new Request('http://localhost/api/public/apps', { headers: bearer(key) }));
const startRun = (key: string, slug: string, inputs: unknown, idempotencyKey?: string) =>
  publicRun(
    new Request(`http://localhost/api/public/apps/${slug}/runs`, {
      method: 'POST',
      headers: { ...bearer(key), ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
      body: JSON.stringify({ inputs }),
    }),
    params({ appSlug: slug })
  );
const runStatus = (key: string, runId: string) => publicStatus(new Request('http://localhost', { headers: bearer(key) }), params({ runId }));
const disconnect = (key: string) => disconnectRoute(new Request('http://localhost', { method: 'POST', headers: bearer(key) }));
const ok = <T,>(result: { ok: boolean; data?: T; error?: string }) => {
  if (!result.ok) throw new Error(`Action failed: ${result.error}`);
  return result.data as T;
};
async function publishResumeScreener() {
  const { workflowId } = ok(await createWorkflowFromTemplate('resume-screener'));
  expect((await publishWorkflowApp(workflowId, { name: 'Resume Screener' })).ok).toBe(true);
  return workflowId;
}
const INPUTS = { job_description: 'Backend engineer', candidate: 'Ada', resume: 'Go, Postgres' };

describe('what the extension may ask for', () => {
  const { fields } = newRequest();
  const production = { NODE_ENV: 'production', CHROME_EXTENSION_IDS: ` ${ID} ,${'a'.repeat(32)}` };

  it('accepts only the extensions of this server', () => {
    expect(parseConnectRequest(fields, production)).toEqual(expect.objectContaining({ clientId: ID }));
    const other = { ...fields, client_id: OTHER_ID, redirect_uri: `https://${OTHER_ID}.chromiumapp.org/` };
    expect(parseConnectRequest(other, production)).toBe('unknown-extension');
    expect(parseConnectRequest(fields, { NODE_ENV: 'production', CHROME_EXTENSION_IDS: ' ' })).toBe('not-set-up');
    // On a developer's computer any id works, unless some are listed.
    expect(parseConnectRequest(other, { NODE_ENV: 'development' })).toEqual(expect.objectContaining({ clientId: OTHER_ID }));
    expect(parseConnectRequest(other, { ...production, NODE_ENV: 'development' })).toBe('unknown-extension');
  });

  it.each([
    ['another website', { redirect_uri: 'https://evil.example/' }],
    ['another extension', { redirect_uri: `https://${OTHER_ID}.chromiumapp.org/` }],
    ['a look-alike address', { redirect_uri: `https://${ID}.chromiumapp.org.evil.example/` }],
    ['another path', { redirect_uri: `https://${ID}.chromiumapp.org/x` }],
    ['plain http', { redirect_uri: `http://${ID}.chromiumapp.org/` }],
    ['an odd id', { client_id: 'not-an-id', redirect_uri: 'https://not-an-id.chromiumapp.org/' }],
    ['no state', { state: '' }],
    ['no secret', { code_challenge: '' }],
    ['a value given twice', { state: ['a', 'b'] }],
  ])('refuses %s', (_what, change) => {
    expect(parseConnectRequest({ ...fields, ...change }, production)).toBe('invalid');
  });
});

describeDb('Chrome connections', () => {
  beforeAll(async () => {
    process.env.AI_PROVIDER = 'mock';
    delete process.env.TRIGGER_PROJECT_REF;
    await db.$executeRawUnsafe('TRUNCATE "WorkflowApp", "WorkflowAppVersion", "WorkflowRun", "Workflow", "MembershipChange", "AuditLog", "Member", "Workspace" CASCADE');
  });
  afterAll(async () => {
    delete process.env.AI_PROVIDER;
    await db.$disconnect();
  });

  describe('the one-time code', () => {
    beforeEach(asAlice);

    it('is swapped for a key once, by the extension that asked', async () => {
      const { verifier, fields } = newRequest();
      const url = new URL(await pressConnect(fields));
      expect(url.origin + url.pathname).toBe(fields.redirect_uri);
      expect(url.searchParams.get('state')).toBe(fields.state);
      const code = url.searchParams.get('code')!;
      const stored = await db.chromeConnectCode.findMany();
      expect(stored).toHaveLength(1);
      expect(JSON.stringify(stored)).not.toContain(code);

      const answers = await Promise.all([1, 2, 3].map(() => exchange({ code, verifier, device: 'Chrome on macOS' })));
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400, 400]);
      const connection = await answers.find((answer) => answer.status === 200)!.json();
      expect(connection).toEqual({ key: expect.stringMatching(/^nfk_/), workspace: 'Personal workspace', account: 'user_alice@example.com' });
      expect((await exchange({ code, verifier })).status).toBe(400);

      const keys = await db.workspaceApiKey.findMany();
      expect(keys).toEqual([expect.objectContaining({ userId: 'user_alice', name: 'Chrome on macOS' })]);
      expect(JSON.stringify(keys)).not.toContain(connection.key);
      expect(await db.auditLog.count({ where: { action: 'chrome.connected', actorId: 'user_alice', targetId: keys[0].id } })).toBe(1);
    });

    it('is worthless without the secret, and is used up by trying', async () => {
      const { verifier, fields } = newRequest();
      const code = new URL(await pressConnect(fields)).searchParams.get('code');
      expect((await exchange({ code, verifier: newRequest().verifier })).status).toBe(400);
      expect((await exchange({ code, verifier })).status).toBe(400);
    });

    it('expires, and only the latest one counts', async () => {
      const first = newRequest();
      const second = newRequest();
      const firstCode = new URL(await pressConnect(first.fields)).searchParams.get('code');
      const secondCode = new URL(await pressConnect(second.fields)).searchParams.get('code');
      expect((await exchange({ code: firstCode, verifier: first.verifier })).status).toBe(400);
      await db.chromeConnectCode.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
      expect((await exchange({ code: secondCode, verifier: second.verifier })).status).toBe(400);
      expect(await purgeExpiredConnectCodes()).toBe(1);
    });

    it('refuses nonsense', async () => {
      for (const body of [null, [], {}, { code: 1, verifier: 2 }, { code: 'x', verifier: 'short' }]) expect((await exchange(body)).status).toBe(400);
      expect((await tokenRoute(new Request('http://localhost', { method: 'POST', body: 'not json' }))).status).toBe(400);
      expect((await tokenRoute(new Request('http://localhost', { method: 'POST', body: 'x'.repeat(5000) }))).status).toBe(413);
    });

    it('cannot be guessed at speed', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 31; i += 1) statuses.push((await exchange({ code: `guess-${i}`, verifier: newRequest().verifier }, '10.9.9.9')).status);
      expect(statuses.filter((status) => status === 400)).toHaveLength(30);
      expect(statuses.at(-1)).toBe(429);
    });

    it('is not made for a wrong address, or a workspace that was not shown', async () => {
      const { fields } = newRequest();
      expect(await pressConnect({ ...fields, redirect_uri: 'https://evil.example/' })).toContain('not valid');
      expect(await pressConnect(fields, randomUUID())).toContain('switched to another workspace');
      expect(await db.chromeConnectCode.count()).toBe(0);
    });
  });

  describe('what a connection can do', () => {
    it('runs every published tool as that person, unlike an API key', async () => {
      asAlice();
      const workflowId = await publishResumeScreener();
      const { key } = await connect();
      const apiKey = ok(await addApiKey('Zapier')).key;

      expect((await (await listApps(key)).json()).apps).toEqual([expect.objectContaining({ slug: 'resume-screener', workflowId })]);
      expect((await (await listApps(apiKey)).json()).apps).toEqual([]);
      expect((await startRun(apiKey, 'resume-screener', INPUTS)).status).toBe(404);

      const started = await startRun(key, 'resume-screener', INPUTS);
      expect(started.status).toBe(202);
      const { runId } = await started.json();
      expect(await db.workflowRun.findUniqueOrThrow({ where: { id: runId } })).toEqual(expect.objectContaining({ userId: 'user_alice', source: 'chrome' }));
      expect((await runStatus(key, runId)).status).toBe(200);
      expect((await runStatus(apiKey, runId)).status).toBe(404);

      // Another person's connection sees nothing of it.
      asBob();
      const bob = await connect();
      expect((await (await listApps(bob.key)).json()).apps).toEqual([]);
      expect((await runStatus(bob.key, runId)).status).toBe(404);
      expect((await startRun(bob.key, 'resume-screener', INPUTS)).status).toBe(404);

      asAlice();
      ok(await unpublishWorkflowApp(workflowId));
      expect((await (await listApps(key)).json()).apps).toEqual([]);
      expect((await startRun(key, 'resume-screener', INPUTS)).status).toBe(404);
    });

    it('is no key for AI clients (MCP)', async () => {
      asAlice();
      const { key } = await connect();
      const call = (value: string) => mcp(new Request('http://localhost/api/public/mcp', { method: 'POST', headers: bearer(value), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }));
      expect((await call(key)).status).toBe(401);
      expect((await call(ok(await addApiKey('Claude')).key)).status).toBe(200);
    });

    it('stays apart from API keys', async () => {
      asAlice();
      await db.workspaceApiKey.deleteMany();
      await connect();
      const { id } = ok(await addApiKey('Zapier'));
      const connection = ok(await loadChromes());
      expect(connection).toEqual([expect.objectContaining({ device: 'Chrome on Windows', person: 'user_alice@example.com', mine: true })]);
      expect((ok(await loadApiKeys()) as { id: string }[]).map((item) => item.id)).toEqual([id]);
      // Neither list can end what is in the other.
      expect((await removeApiKey(connection[0].id)).ok).toBe(false);
      expect((await removeChrome(id)).ok).toBe(false);
    });
  });

  describe('what ends a connection', () => {
    it('Disconnect in the extension, for that browser only', async () => {
      asAlice();
      const [first, second] = [await connect(), await connect()];
      expect((await disconnect(first.key)).status).toBe(200);
      expect((await listApps(first.key)).status).toBe(401);
      expect((await disconnect(first.key)).status).toBe(401);
      expect((await listApps(second.key)).status).toBe(200);
      expect(await db.auditLog.count({ where: { action: 'chrome.disconnected', actorId: 'user_alice' } })).toBe(1);
      const apiKey = ok(await addApiKey('Zapier')).key;
      expect((await disconnect(apiKey)).status).toBe(403);
      expect((await listApps(apiKey)).status).toBe(200);
    });

    it('in the settings: the own ones, and everyone’s for an Admin', async () => {
      asAdmin();
      const admin = await connect('Admin laptop');
      asErin();
      const erin = await connect('Erin laptop');
      expect(erin.workspace).toBe('Acme Ltd');
      expect(ok(await loadChromes()).map((item) => item.device)).toEqual(['Erin laptop']);
      const adminId = (await db.workspaceApiKey.findFirstOrThrow({ where: { name: 'Admin laptop' } })).id;
      expect(await removeChrome(adminId)).toEqual({ ok: false, error: 'This Chrome is not connected any more.' });
      expect((await listApps(admin.key)).status).toBe(200);

      asAdmin();
      const all = ok(await loadChromes());
      expect(all.map((item) => [item.device, item.person, item.mine])).toEqual([['Erin laptop', 'user_erin@example.com', false], ['Admin laptop', 'user_admin@example.com', true]]);
      asBob();
      expect((await removeChrome(all[0].id)).ok).toBe(false); // another workspace
      asAdmin();
      expect((await removeChrome(all[0].id)).ok).toBe(true);
      expect((await listApps(erin.key)).status).toBe(401);
    });

    it('losing the right to run tools, for as long as that lasts', async () => {
      asErin();
      const { key } = await connect();
      expect((await listApps(key)).status).toBe(200);
      inTeam('user_erin', 'org:viewer')();
      await getActiveWorkspace(); // what the website and the webhook do with a changed role
      expect((await listApps(key)).status).toBe(401);
      expect(await pressConnect(newRequest().fields)).toMatch(/OPERATOR/);
      expect(ok(await loadChromes())).toHaveLength(1);
      asErin();
      await getActiveWorkspace();
      expect((await listApps(key)).status).toBe(200);
    });

    it('leaving the team, also between pressing Connect and the swap', async () => {
      asErin();
      const { key } = await connect();
      const { verifier, fields } = newRequest();
      const code = new URL(await pressConnect(fields)).searchParams.get('code');
      mockEvent = { type: 'organizationMembership.deleted', data: { organization: { id: 'org_chrome' }, public_user_data: { user_id: 'user_erin' } } };
      expect((await clerkWebhook(new Request('http://localhost') as never)).status).toBe(200);
      expect((await listApps(key)).status).toBe(401);
      expect((await exchange({ code, verifier })).status).toBe(400);
      // The session token from before lives on for a minute, and an open tab uses it (R-3).
      await expect(getActiveWorkspace()).rejects.toThrow('not a member of this workspace any more');
      expect(await db.member.count({ where: { clerkUserId: 'user_erin' } })).toBe(0);
      const team = await db.workspace.findFirstOrThrow({ where: { clerkOrgId: 'org_chrome' } });
      expect(await pressConnect(newRequest().fields, team.id)).toContain('not a member of this workspace any more');
      expect((await listApps(key)).status).toBe(401);
      // Coming back later, with a new token, doesn't bring the old connection to life.
      asErin();
      mockSession.sessionClaims = { iat: Date.now() / 1000 + 1 };
      await getActiveWorkspace();
      expect((await listApps(key)).status).toBe(401);
      expect(await db.auditLog.findFirst({ where: { action: 'member.removed' } })).toEqual(expect.objectContaining({ meta: { chromesDisconnected: expect.any(Number) } }));
    });

    it('a lowered role, also for the session token from before it (R-3)', async () => {
      const says = async (type: string, role: string, timestamp: number) => {
        mockEvent = { type: `organizationMembership.${type}`, timestamp, data: { role, organization: { id: 'org_dora', name: 'Acme Ltd' }, public_user_data: { user_id: 'user_dora' } } };
        expect((await clerkWebhook(new Request('http://localhost') as never)).status).toBe(200);
      };
      const roleNow = async () => (await db.member.findFirst({ where: { clerkUserId: 'user_dora' } }))?.role;
      const token = (orgRole: string, at: number) => {
        mockSession = { userId: 'user_dora', orgId: 'org_dora', orgRole, orgSlug: 'dora-team', sessionClaims: { iat: Math.floor(at / 1000) } };
      };
      const start = Date.now() - 60_000;
      token('org:member', start);
      const { key } = await connect();
      await says('updated', 'org:viewer', start + 10_000);
      expect((await listApps(key)).status).toBe(401);
      expect((await getActiveWorkspace()).role).toBe('VIEWER'); // the old token says Operator
      expect([await roleNow(), (await listApps(key)).status]).toEqual(['VIEWER', 401]);
      expect(await pressConnect(newRequest().fields)).toMatch(/OPERATOR/);

      // A late delivery of older news changes nothing; a newer token counts again.
      await says('updated', 'org:admin', start + 5_000);
      expect(await roleNow()).toBe('VIEWER');
      token('org:member', start + 20_000);
      expect((await getActiveWorkspace()).role).toBe('OPERATOR');
      expect((await listApps(key)).status).toBe(200);

      // Removed and invited again.
      await says('deleted', 'org:member', start + 30_000);
      await expect(getActiveWorkspace()).rejects.toThrow('not a member');
      await says('created', 'org:member', start + 31_000);
      expect((await getActiveWorkspace()).role).toBe('OPERATOR');
      expect((await listApps(key)).status).toBe(401); // the connection is gone for good
      // Kept for a webhook that comes late or is sent again, and then forgotten.
      expect(await purgeOldMembershipChanges(new Date(start + 29 * 24 * 3_600_000))).toBe(0);
      expect(await purgeOldMembershipChanges(new Date(start + 31 * 24 * 3_600_000))).toBeGreaterThan(0);
    });

    it('deleting the account or the workspace', async () => {
      personal('user_gone')();
      const gone = await connect();
      const { verifier, fields } = newRequest();
      const code = new URL(await pressConnect(fields)).searchParams.get('code');
      mockEvent = { type: 'user.deleted', data: { id: 'user_gone' } };
      await clerkWebhook(new Request('http://localhost') as never);
      expect((await listApps(gone.key)).status).toBe(401);
      // Neither a code from before nor the session that still runs gives a new key (R-7).
      expect(await db.chromeConnectCode.count({ where: { userId: 'user_gone' } })).toBe(0);
      expect((await exchange({ code, verifier })).status).toBe(400);
      expect(await pressConnect(newRequest().fields)).toBe('This account was deleted.');

      personal('user_closing')();
      const closing = await connect();
      const ctx = await getActiveWorkspace();
      await deleteWorkspace(ctx, ctx.workspace.slug);
      expect((await listApps(closing.key)).status).toBe(401);

      asAdmin();
      const team = await connect();
      await db.workspace.update({ where: { clerkOrgId: 'org_chrome' }, data: { deletedAt: new Date() } });
      expect((await listApps(team.key)).status).toBe(401);
      await db.workspace.update({ where: { clerkOrgId: 'org_chrome' }, data: { deletedAt: null } });
    });

    it('too many: the one not used for longest makes room', async () => {
      personal('user_many')();
      const keys: string[] = [];
      for (let i = 0; i < MAX_CHROMES_PER_PERSON; i += 1) keys.push((await connect(`Chrome ${i}`)).key);
      expect((await listApps(keys[0])).status).toBe(200); // used just now
      await connect('One more');
      expect(await db.workspaceApiKey.count({ where: { userId: 'user_many', revokedAt: null } })).toBe(MAX_CHROMES_PER_PERSON);
      expect((await listApps(keys[0])).status).toBe(200);
      expect((await listApps(keys[1])).status).toBe(401);
    });

    it('teams can only connect when NextFlow hears who leaves', async () => {
      const env = process.env as Record<string, string | undefined>;
      const { NODE_ENV } = env;
      asAdmin();
      const { fields } = newRequest();
      try {
        Object.assign(env, { NODE_ENV: 'production', CHROME_EXTENSION_IDS: ID, RATE_LIMIT_ALLOW_MEMORY: 'true' });
        expect(await pressConnect(fields)).toContain('not set up for teams');
        env.CLERK_WEBHOOK_SIGNING_SECRET = 'whsec_x';
        expect(await pressConnect(fields)).toContain('chromiumapp.org');
      } finally {
        env.NODE_ENV = NODE_ENV;
        for (const name of ['CHROME_EXTENSION_IDS', 'RATE_LIMIT_ALLOW_MEMORY', 'CLERK_WEBHOOK_SIGNING_SECRET']) delete env[name];
      }
    });
  });

  it('a start repeated after the server died in the middle leads to the same run', async () => {
    asAlice();
    await publishResumeScreener();
    const { key } = await connect();
    const { slug } = (await (await listApps(key)).json()).apps[0];
    const { runId } = await (await startRun(key, slug, INPUTS, 'press-1')).json();
    // The server died after creating the run, before it wrote down its answer.
    await db.idempotencyKey.updateMany({ where: { key: 'press-1' }, data: { responseStatus: null, createdAt: new Date(Date.now() - IN_PROGRESS_LEASE_MS - 1000) } });
    const runs = await db.workflowRun.count();
    const again = await startRun(key, slug, INPUTS, 'press-1');
    expect(again.status).toBe(202);
    expect((await again.json()).runId).toBe(runId);
    expect(await db.workflowRun.count()).toBe(runs);
    // Another press is another run.
    expect((await (await startRun(key, slug, INPUTS, 'press-2')).json()).runId).not.toBe(runId);
    // Let the background work finish before the database closes.
    for (let i = 0; i < 100 && (await db.workflowRun.count({ where: { status: 'running' } })) > 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  });
});
