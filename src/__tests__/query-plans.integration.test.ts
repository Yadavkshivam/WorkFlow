/**
 * @jest-environment node
 *
 * Query plans for the busiest queries. Fills the test database with tens of
 * thousands of rows across many workspaces, runs ANALYZE, and checks with
 * EXPLAIN that each hot query uses an index instead of reading the whole
 * table. A failure here means a new query (or a dropped index) will slow
 * down as customers grow: add an index in prisma/schema.prisma.
 */
jest.mock('server-only', () => ({}));

import { db } from '@/lib/db';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL) ? describe : describe.skip;

const WORKSPACES = 50;
const PER_WORKSPACE = 400; // 20,000 rows per big table

type PlanNode = { 'Node Type': string; 'Relation Name'?: string; Plans?: PlanNode[] };

function seqScans(node: PlanNode, found: string[] = []): string[] {
  if (node['Node Type'] === 'Seq Scan' && node['Relation Name']) found.push(node['Relation Name']);
  for (const child of node.Plans ?? []) seqScans(child, found);
  return found;
}

async function plan(sql: string, ...params: unknown[]) {
  const rows = await db.$queryRawUnsafe<{ 'QUERY PLAN': [{ Plan: PlanNode }] }[]>(`EXPLAIN (FORMAT JSON) ${sql}`, ...params);
  return rows[0]['QUERY PLAN'][0].Plan;
}

describeDb('query plans on hot paths', () => {
  const ws = 'w25'; // a workspace in the middle of the data

  beforeAll(async () => {
    await db.$executeRawUnsafe('TRUNCATE "Workspace" CASCADE');
    await db.$executeRawUnsafe(`INSERT INTO "Workspace" (id, name, slug, "updatedAt") SELECT 'w' || g, 'W' || g, 'qp-' || g, now() FROM generate_series(1, ${WORKSPACES}) g`);
    const each = `FROM generate_series(1, ${WORKSPACES}) w, generate_series(1, ${PER_WORKSPACE}) i`;
    await db.$executeRawUnsafe(`INSERT INTO "Document" (id, "workspaceId", "uploadedById", "fileName", "mimeType", "sizeBytes", "storageKey", "updatedAt")
      SELECT 'd' || w || '-' || i, 'w' || w, 'u', 'f.pdf', 'application/pdf', 1, 'k' || w || '-' || i, now() ${each}`);
    await db.$executeRawUnsafe(`INSERT INTO "Invoice" (id, "workspaceId", "documentId", "createdById", "updatedAt", "vendorKey", "createdAt")
      SELECT 'i' || w || '-' || i, 'w' || w, 'd' || w || '-' || i, 'u', now(), 'vendor' || (i % 40), now() - (i || ' minutes')::interval ${each}`);
    await db.$executeRawUnsafe(`INSERT INTO "Lead" (id, "workspaceId", source, name, "updatedAt", "emailKey", stage, "createdAt")
      SELECT 'l' || w || '-' || i, 'w' || w, 'manual', 'L', now(), 'l' || i || '@x.com', (ARRAY['NEW','CONTACTED','QUALIFIED','PROPOSAL','WON','LOST'])[1 + i % 6]::"LeadStage", now() - (i || ' minutes')::interval ${each}`);
    await db.$executeRawUnsafe(`INSERT INTO "AuditLog" (id, "workspaceId", "actorId", action, "targetType", "createdAt")
      SELECT 'a' || w || '-' || i, 'w' || w, 'u', 'x', 'y', now() - (i || ' minutes')::interval ${each}`);
    await db.$executeRawUnsafe(`INSERT INTO "Reminder" (id, "workspaceId", "leadId", "ownerId", "dueAt", "createdById", "updatedAt", status)
      SELECT 'r' || w || '-' || i, 'w' || w, 'l' || w || '-' || i, 'u', now() + ((i - 5) || ' days')::interval, 'u', now(), CASE WHEN i % 10 = 0 THEN 'SCHEDULED' ELSE 'DONE' END::"ReminderStatus" ${each}`);
    await db.$executeRawUnsafe(`INSERT INTO "IdempotencyKey" (id, "workspaceId", scope, key, "requestHash", "expiresAt")
      SELECT 'k' || w || '-' || i, 'w' || w, 's', 'k' || i, 'h', now() + ((i - 3) || ' hours')::interval ${each}`);
    await db.$executeRawUnsafe(`INSERT INTO "JobFailure" (id, "workspaceId", job, attempts, error, "createdAt")
      SELECT 'j' || w || '-' || i, 'w' || w, 'invoice.extract', 3, 'e', now() - (i || ' minutes')::interval ${each}`);
    await db.$executeRawUnsafe('ANALYZE');
  }, 120_000);

  afterAll(async () => {
    await db.$executeRawUnsafe('TRUNCATE "Workspace" CASCADE');
    await db.$disconnect();
  });

  const cases: [string, string, unknown[]][] = [
    ['invoice list (newest first)', `SELECT * FROM "Invoice" WHERE "workspaceId" = $1 ORDER BY "createdAt" DESC LIMIT 50`, [ws]],
    ['invoice duplicate candidates', `SELECT id FROM "Invoice" WHERE "workspaceId" = $1 AND "vendorKey" = $2 AND id <> $3`, [ws, 'vendor7', 'x']],
    ['lead board column', `SELECT * FROM "Lead" WHERE "workspaceId" = $1 AND stage = 'QUALIFIED'::"LeadStage" LIMIT 100`, [ws]],
    ['lead dedupe by email', `SELECT id FROM "Lead" WHERE "workspaceId" = $1 AND "emailKey" = $2`, [ws, 'l9@x.com']],
    ['activity log page', `SELECT * FROM "AuditLog" WHERE "workspaceId" = $1 ORDER BY "createdAt" DESC LIMIT 100`, [ws]],
    ['due reminders (cron)', `SELECT id FROM "Reminder" WHERE status = 'SCHEDULED'::"ReminderStatus" AND "dueAt" <= now() LIMIT 100`, []],
    ['expired idempotency keys (cron)', `DELETE FROM "IdempotencyKey" WHERE "expiresAt" < now() - interval '1000 days'`, []],
    ['unresolved job failures', `SELECT * FROM "JobFailure" WHERE "workspaceId" = $1 AND "resolvedAt" IS NULL ORDER BY "createdAt" DESC LIMIT 20`, [ws]],
  ];

  it.each(cases)('%s uses an index', async (_name, sql, params) => {
    expect(seqScans(await plan(sql, ...params))).toEqual([]);
  });
});
