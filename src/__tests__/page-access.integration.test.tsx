/**
 * @jest-environment node
 *
 * People who may not use a workspace or a page are told why, instead of
 * getting a crash page (BUG-7, BUG-16). Real pages against a real Postgres.
 */
let mockSession: { userId: string | null; orgId: string | null; orgRole: string | null; orgSlug: string | null };

jest.mock('server-only', () => ({}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn(), unstable_noStore: jest.fn() }));
jest.mock('next/navigation', () => ({ redirect: jest.fn((to: string) => { throw new Error(`redirect ${to}`); }), useRouter: jest.fn(), usePathname: () => '/w/seats' }));
jest.mock('@trigger.dev/sdk/v3', () => ({ tasks: { trigger: jest.fn() } }));
jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn(async () => mockSession),
  clerkClient: jest.fn(async () => ({ organizations: { getOrganization: async () => ({ name: 'Team' }) }, users: { getUser: async () => null } })),
}));
jest.mock('@clerk/nextjs', () => ({ UserButton: () => null, OrganizationSwitcher: () => 'switch workspace' }));

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '@/lib/db';
import { getActiveWorkspace } from '@/lib/auth/workspace';
import Layout from '@/app/w/[slug]/layout';
import IndexPage from '@/app/w/page';
import CreateRedirect from '@/app/create/page';
import UsagePage from '@/app/w/[slug]/usage/page';
import ExportsPage from '@/app/w/[slug]/invoices/exports/page';
import InvoicesPage from '@/app/w/[slug]/invoices/page';
import LeadsPage from '@/app/w/[slug]/leads/page';
import CreatePage from '@/app/w/[slug]/create/page';
import WorkflowPage from '@/app/workflow/[id]/page';
import ConnectChromePage from '@/app/connect/chrome/page';

const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(process.env.TEST_DATABASE_URL ?? '') ? describe : describe.skip;
const inTeam = (userId: string, orgRole: string) => (mockSession = { userId, orgId: 'org_seats', orgRole, orgSlug: 'seats' });
const html = async (page: Promise<ReactElement | never>) => renderToStaticMarkup(await page).replace(/&#x27;/g, "'");
const EXTENSION = 'agkopnnhoaedfdaidlpgicjhdoljagcd';
const connect = () =>
  ConnectChromePage({ searchParams: Promise.resolve({ client_id: EXTENSION, redirect_uri: `https://${EXTENSION}.chromiumapp.org/`, state: 's'.repeat(22), code_challenge: 'c'.repeat(43) }) });
const outside = (): [string, () => Promise<ReactElement | never>][] => [
  ['every page of a workspace', () => Layout({ children: 'the page', params: Promise.resolve({ slug: 'seats' }) })],
  ['/w', () => IndexPage() as Promise<ReactElement>],
  ['/create', () => CreateRedirect() as Promise<ReactElement>],
  ['the canvas', () => WorkflowPage({ params: Promise.resolve({ id: 'x' }) })],
  ['/connect/chrome', connect],
];

it('every signed-in page explains a refusal itself', () => {
  const pages = execSync('find src/app -name page.tsx -o -name layout.tsx', { encoding: 'utf8' }).trim().split('\n');
  expect(pages.length).toBeGreaterThan(20);
  expect(pages.filter((file) => /\b(requireWorkspace|getActiveWorkspace)\(/.test(readFileSync(file, 'utf8')))).toEqual([]);
});

describeDb('people who may not', () => {
  beforeAll(async () => {
    process.env.CHROME_EXTENSION_IDS = EXTENSION;
    await db.$executeRawUnsafe('TRUNCATE "AuditLog", "Member", "Workspace" CASCADE');
  });
  afterAll(() => db.$disconnect());

  it('open a team that is full are told so, and the owner can see it', async () => {
    for (const [user, role] of [['user_boss', 'org:admin'], ['user_two', 'org:member']]) {
      inTeam(user, role);
      await getActiveWorkspace();
    }
    inTeam('user_three', 'org:member');
    for (const [name, page] of outside()) {
      const text = await html(page());
      expect([name, text]).toEqual([name, expect.stringContaining('This workspace has reached its limit of 2 members.')]);
      expect(text).toContain('switch workspace');
      expect(text).not.toContain('the page');
    }
    expect(await db.auditLog.findMany({ where: { action: 'member.no_seat_left' }, select: { actorId: true, targetId: true } })).toEqual([{ actorId: 'user_three', targetId: 'user_three' }]);
    expect(await db.member.count({ where: { clerkUserId: 'user_three' } })).toBe(0);
  });

  it('see a page are told who may', async () => {
    inTeam('user_two', 'org:member');
    expect(await html(UsagePage())).toContain('Only Admins can see this page. Your role in this workspace is operator.');
    inTeam('user_two', 'org:viewer');
    expect(await html(UsagePage())).toContain('Your role in this workspace is viewer.');
    expect(await html(ExportsPage())).toContain('Only Operators and Admins can see this page.');
    inTeam('user_boss', 'org:admin');
    expect(await html(UsagePage())).toContain('By month');
  });

  it('open a team that was closed are told so', async () => {
    await db.workspace.updateMany({ where: { clerkOrgId: 'org_seats' }, data: { deletedAt: new Date() } });
    inTeam('user_boss', 'org:admin');
    for (const [name, page] of outside()) expect([name, await html(page())]).toEqual([name, expect.stringContaining('This workspace was deleted by its owner.')]);
  });

  it('hand-typed or odd filters in an address give the page, not a crash (BUG-24)', async () => {
    mockSession = { userId: 'user_filters', orgId: null, orgRole: null, orgSlug: null };
    const twice = ['a', 'b'];
    for (const searchParams of [{ status: 'nonsense' }, { status: ['APPROVED', 'FAILED'] }, { q: twice }, { q: '\u0000' }, { q: 'a\u0000\ud83d' }, { exceptions: ['1', '1'] }]) {
      expect(await html(InvoicesPage({ params: Promise.resolve({ slug: 'me' }), searchParams: Promise.resolve(searchParams) } as never))).toContain('Invoices');
    }
    for (const searchParams of [{ q: twice }, { q: '\u0000' }, { mine: ['1', '1'] }]) {
      expect(await html(LeadsPage({ searchParams: Promise.resolve(searchParams) }))).toContain('Leads');
    }
    for (const workflow of ['\u0000', ['x', 'y'], 'nothing']) {
      expect((await CreatePage({ searchParams: Promise.resolve({ workflow }) })).props).toMatchObject({ initial: null });
    }
  });
});
