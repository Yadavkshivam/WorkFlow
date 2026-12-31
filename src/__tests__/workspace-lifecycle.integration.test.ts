/**
 * @jest-environment node
 *
 * Workspace data export, deletion (immediate for personal, delayed purge for
 * team workspaces) and per-plan seat limits.
 */
type MockSession = { userId: string | null; orgId: string | null; orgRole: string | null; orgSlug: string | null };
let mockSession: MockSession = { userId: null, orgId: null, orgRole: null, orgSlug: null };

jest.mock('server-only', () => ({}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn(), unstable_noStore: jest.fn() }));
jest.mock('@trigger.dev/sdk/v3', () => ({ tasks: { trigger: jest.fn() } }));
jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn(async () => mockSession),
  clerkClient: jest.fn(async () => ({ organizations: { getOrganization: async () => ({ name: 'Team' }) } })),
}));

jest.mock('@clerk/nextjs/webhooks', () => ({ verifyWebhook: jest.fn(async (req: Request) => req.json()) }));

import { db } from '@/lib/db';
import { getActiveWorkspace } from '@/lib/auth/workspace';
import { getStorage } from '@/integrations/storage';
import { GET as exportRoute } from '@/app/api/workspace/export/route';
import { deleteWorkspaceAction } from '@/actions/workspace';
import { purgeDeletedWorkspaces, DELETION_RETENTION_DAYS } from '@/modules/workspace/lifecycle';
import { POST as clerkWebhook } from '@/app/api/webhooks/clerk/route';
import type { NextRequest } from 'next/server';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL) ? describe : describe.skip;

const personal = (userId: string) => (mockSession = { userId, orgId: null, orgRole: null, orgSlug: null });
const inOrg = (userId: string, orgRole: string) => (mockSession = { userId, orgId: 'org_life', orgRole, orgSlug: 'life' });

describeDb('workspace lifecycle', () => {
  beforeEach(async () => {
    process.env.RATE_LIMIT_ALLOW_MEMORY = 'true';
    await db.$executeRawUnsafe('TRUNCATE "MembershipChange", "Workspace" CASCADE');
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it('exports the workspace as JSON without secrets, and audits it', async () => {
    personal('user_exp');
    const { workspace } = await getActiveWorkspace();
    await db.leadSource.create({ data: { workspaceId: workspace.id, kind: 'WEBHOOK', name: 'CRM', publicId: 'pub_exp', secretCiphertext: 'SECRET-CIPHER', createdById: 'user_exp' } });
    await db.lead.create({ data: { workspaceId: workspace.id, name: 'Ada', source: 'manual' } });

    const res = await exportRoute();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/attachment; filename=".*-export-\d{4}-\d{2}-\d{2}\.json"/);
    const text = await res.text();
    expect(text).not.toContain('SECRET-CIPHER');
    const body = JSON.parse(text);
    expect(body.format).toBe('nextflow-workspace-export');
    expect(body.leads.map((l: { name: string }) => l.name)).toEqual(['Ada']);
    expect(body.leadSources[0]).not.toHaveProperty('secretCiphertext');
    expect(await db.auditLog.count({ where: { workspaceId: workspace.id, action: 'workspace.exported' } })).toBe(1);
  });

  it('leaves the keys of HTTP steps out of every copy of the steps (BUG-21)', async () => {
    personal('user_exp');
    const { workspace } = await getActiveWorkspace();
    const nodes = [{ id: 'h', type: 'httpNode', position: { x: 0, y: 0 }, data: { method: 'POST', url: 'https://api.example.com/x?token=SUPERSECRET', headers: 'Authorization: Bearer SUPERSECRET', body: '{"key":"SUPERSECRET"}' } }];
    const owned = { workspaceId: workspace.id, userId: 'user_exp' };
    const workflow = await db.workflow.create({ data: { ...owned, name: 'Sender', nodes, edges: [], undo: { nodes, edges: [] } } });
    await db.workflowApp.create({ data: { workspaceId: workspace.id, workflowId: workflow.id, slug: 'sender', name: 'Sender', createdById: 'user_exp', versions: { create: { workspaceId: workspace.id, version: 1, nodes, edges: [], inputSchema: [], publishedById: 'user_exp' } } } });
    await db.workflowRun.create({ data: { ...owned, workflowId: workflow.id, status: 'success', scope: 'full', definition: { nodes, edges: [] } } });

    const text = await (await exportRoute()).text();
    expect(text).not.toContain('SUPERSECRET');
    const body = JSON.parse(text);
    const safe = expect.objectContaining({ id: 'h', data: expect.objectContaining({ method: 'POST', url: 'https://api.example.com/••••••', headers: 'Authorization: ••••••' }) });
    expect([body.workflows[0].nodes, body.appVersions[0].nodes, body.workflowRuns[0].definition.nodes]).toEqual([[safe], [safe], [safe]]);
  });

  it('streams the export, whole, also when it is large (R-2)', async () => {
    personal('user_exp');
    const { workspace } = await getActiveWorkspace();
    const message = `${'x'.repeat(499_990)}${'😀'.repeat(40)}${'ü'.repeat(900_000)}`;
    await db.lead.create({ data: { workspaceId: workspace.id, name: 'Ada', source: 'manual', message } });
    const reader = (await exportRoute()).body!.getReader();
    const pieces: Uint8Array[] = [];
    for (let next = await reader.read(); !next.done; next = await reader.read()) pieces.push(next.value);
    expect(Math.max(...pieces.map((piece) => piece.byteLength))).toBeLessThan(2_000_000);
    expect(JSON.parse(Buffer.concat(pieces).toString('utf8')).leads[0].message).toBe(message);
  });

  it('only lets owners export', async () => {
    inOrg('user_admin', 'org:admin');
    expect((await exportRoute()).status).toBe(403);
  });

  it('erases a personal workspace and its files at once, after the slug is typed', async () => {
    personal('user_del');
    const { workspace } = await getActiveWorkspace();
    const key = `test/${workspace.id}/file.pdf`;
    await getStorage().putObject(key, new Uint8Array([1, 2, 3]), 'application/pdf');
    const document = await db.document.create({ data: { workspaceId: workspace.id, uploadedById: 'user_del', fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 3, storageKey: key } });
    // Invoice.document is onDelete: Restrict, so erasure must not depend on cascade order.
    await db.invoice.create({ data: { workspaceId: workspace.id, documentId: document.id, createdById: 'user_del' } });

    expect(await deleteWorkspaceAction('wrong')).toEqual({ ok: false, error: expect.stringMatching(/confirm/) });
    expect(await db.workspace.count({ where: { id: workspace.id } })).toBe(1);

    expect(await deleteWorkspaceAction(workspace.slug)).toEqual({ ok: true, data: { erased: true } });
    expect(await db.workspace.count({ where: { id: workspace.id } })).toBe(0);
    expect(await db.document.count({ where: { workspaceId: workspace.id } })).toBe(0);
    expect(await db.invoice.count({ where: { workspaceId: workspace.id } })).toBe(0);
    expect(await getStorage().getObject(key)).toBeNull();
  });

  it('closes a team workspace now and purges it after the retention period', async () => {
    inOrg('user_owner', 'org:owner');
    const { workspace } = await getActiveWorkspace();
    expect(await deleteWorkspaceAction(workspace.slug)).toEqual({ ok: true, data: { erased: false } });
    await expect(getActiveWorkspace()).rejects.toThrow(/deleted/);

    expect(await purgeDeletedWorkspaces()).toBe(0);
    const later = new Date(Date.now() + (DELETION_RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000);
    expect(await purgeDeletedWorkspaces(later)).toBe(1);
    expect(await db.workspace.count({ where: { id: workspace.id } })).toBe(0);
  });

  it('refuses a new member beyond the plan seat limit but keeps existing members', async () => {
    // Free plan: 2 seats.
    inOrg('user_a', 'org:admin');
    const { workspace } = await getActiveWorkspace();
    inOrg('user_b', 'org:member');
    await getActiveWorkspace();
    inOrg('user_c', 'org:member');
    await expect(getActiveWorkspace()).rejects.toThrow(/limit of 2 members/);
    expect(await db.member.count({ where: { workspaceId: workspace.id } })).toBe(2);

    // Existing members still get in, and an upgrade frees seats.
    inOrg('user_b', 'org:member');
    await expect(getActiveWorkspace()).resolves.toBeTruthy();
    await db.workspace.update({ where: { id: workspace.id }, data: { plan: 'starter', planStatus: 'active' } });
    inOrg('user_c', 'org:member');
    await expect(getActiveWorkspace()).resolves.toBeTruthy();
  });

  it('applies the seat limit to Clerk membership webhooks, created or updated', async () => {
    inOrg('user_a', 'org:admin');
    const { workspace } = await getActiveWorkspace();
    inOrg('user_b', 'org:member');
    await getActiveWorkspace();

    const membership = (type: string, userId: string, role = 'org:member') =>
      clerkWebhook(
        new Request('http://localhost/api/webhooks/clerk', {
          method: 'POST',
          body: JSON.stringify({ type, data: { public_user_data: { user_id: userId }, organization: { id: 'org_life', name: 'Team', slug: 'life' }, role } }),
        }) as unknown as NextRequest,
      );

    expect((await membership('organizationMembership.created', 'user_c')).status).toBe(200);
    // A role change for someone refused earlier must not add them past the limit.
    expect((await membership('organizationMembership.updated', 'user_c', 'org:admin')).status).toBe(200);
    expect(await db.member.count({ where: { workspaceId: workspace.id, clerkUserId: 'user_c' } })).toBe(0);
    expect(await db.auditLog.count({ where: { workspaceId: workspace.id, action: 'member.seat_limit_reached', targetId: 'user_c' } })).toBe(2);

    // Existing members keep getting role updates.
    expect((await membership('organizationMembership.updated', 'user_b', 'org:admin')).status).toBe(200);
    expect((await db.member.findFirstOrThrow({ where: { workspaceId: workspace.id, clerkUserId: 'user_b' } })).role).toBe('ADMIN');
  });
});
