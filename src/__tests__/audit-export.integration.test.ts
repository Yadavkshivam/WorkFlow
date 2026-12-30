/**
 * @jest-environment node
 *
 * Audit-log CSV export: roles, date range, tenant isolation, and that the
 * export is itself audited.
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
import { getActiveWorkspace } from '@/lib/auth/workspace';
import { GET as exportRoute } from '@/app/api/audit-log/export/route';
import { buildAuditCsv, parseRange } from '@/modules/audit/export';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL) ? describe : describe.skip;

const asAdmin = () => (mockSession = { userId: 'user_admin', orgId: 'org_a', orgRole: 'org:admin', orgSlug: 'a' });
const asMember = () => (mockSession = { userId: 'user_member', orgId: 'org_a', orgRole: 'org:member', orgSlug: 'a' });
const asOtherAdmin = () => (mockSession = { userId: 'user_other', orgId: 'org_b', orgRole: 'org:admin', orgSlug: 'b' });
const call = (query = '') => exportRoute(new Request(`http://test/api/audit-log/export${query}`));

describe('audit CSV helpers', () => {
  it('neutralises formulas and quotes JSON details', () => {
    const csv = buildAuditCsv([
      { id: '1', createdAt: new Date('2026-01-02T03:04:05Z'), actorId: '=cmd()', action: 'invoice.approved', targetType: 'invoice', targetId: 'inv_1', meta: { note: 'a,b' } },
    ]);
    const [header, row] = csv.trim().split('\r\n');
    expect(header).toBe('id,created_at_utc,actor_id,action,target_type,target_id,details');
    expect(row).toContain("'=cmd()");
    expect(row).toContain('"{""note"":""a,b""}"');
  });

  it('parses inclusive day ranges and rejects bad input', () => {
    const { from, to } = parseRange('2026-01-01', '2026-01-31');
    expect(from?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(to.toISOString()).toBe('2026-02-01T00:00:00.000Z');
    expect(() => parseRange('01/02/2026', null)).toThrow('from must be a date');
    expect(() => parseRange('2026-02-01', '2026-01-01')).toThrow('from must be before to');
  });
});

describeDb('audit log export (database)', () => {
  beforeAll(async () => {
    await db.$executeRawUnsafe('TRUNCATE "AuditLog", "Usage", "Member", "Workspace" CASCADE');
    asOtherAdmin();
    const other = await getActiveWorkspace();
    await db.auditLog.create({ data: { workspaceId: other.workspace.id, actorId: 'user_other', action: 'secret.other_tenant', targetType: 'x' } });

    asAdmin();
    const { workspace } = await getActiveWorkspace();
    await db.auditLog.createMany({
      data: [
        { workspaceId: workspace.id, actorId: 'user_admin', action: 'invoice.approved', targetType: 'invoice', targetId: 'inv_old', createdAt: new Date('2026-01-15T10:00:00Z') },
        { workspaceId: workspace.id, actorId: 'user_admin', action: 'lead.deleted', targetType: 'lead', targetId: 'lead_new', createdAt: new Date('2026-03-15T10:00:00Z') },
      ],
    });
  });

  afterAll(() => db.$disconnect());

  it('refuses members', async () => {
    asMember();
    expect((await call()).status).toBe(403);
  });

  it('exports only this workspace, filtered by date, and audits the export', async () => {
    asAdmin();
    const res = await call('?from=2026-03-01&to=2026-03-31');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="audit-log-.*\.csv"/);
    const body = await res.text();
    expect(body).toContain('lead.deleted');
    expect(body).not.toContain('invoice.approved');
    expect(body).not.toContain('secret.other_tenant');

    const { workspace } = await getActiveWorkspace();
    const logged = await db.auditLog.findFirst({ where: { workspaceId: workspace.id, action: 'audit_log.exported' } });
    expect(logged?.meta).toMatchObject({ rows: 1 });
  });

  it('rejects an invalid range with 422', async () => {
    asAdmin();
    expect((await call('?from=2026-05-01&to=2026-04-01')).status).toBe(422);
  });
});
