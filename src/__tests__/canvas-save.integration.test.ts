/**
 * @jest-environment node
 *
 * Saving the canvas against a real Postgres: nobody's work is overwritten
 * without a word (BUG-11), and a save whose answer got lost is recognised.
 */
let mockUser: string | null = 'user_alice';
let mockOrg: { orgId: string | null; orgRole: string | null; orgSlug: string | null } = { orgId: null, orgRole: null, orgSlug: null };

jest.mock('server-only', () => ({}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.mock('@trigger.dev/sdk/v3', () => ({ tasks: { trigger: jest.fn() } }));
jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn(async () => ({ userId: mockUser, ...mockOrg })),
  clerkClient: jest.fn(async () => ({ organizations: { getOrganization: async () => ({ name: 'Team' }) } })),
}));

import { db } from '@/lib/db';
import { createWorkflow } from '@/actions/workflow';
import { saveCanvas } from '@/test-utils/save-canvas';
import { PUT } from '@/app/api/workflows/[workflowId]/graph/route';

const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(process.env.TEST_DATABASE_URL ?? '') ? describe : describe.skip;

const steps = (text: string) => [{ id: 'a', type: 'templateNode', position: { x: 1, y: 2 }, dragHandle: '.x', data: { template: text } }];

describeDb('saving the canvas', () => {
  let id: string;
  const now = () => db.workflow.findUniqueOrThrow({ where: { id } });
  const textNow = async () => ((await now()).nodes as { data: { template: string } }[])[0].data.template;

  beforeAll(async () => {
    await db.$executeRawUnsafe('TRUNCATE "Workflow", "AuditLog", "Member", "Workspace" CASCADE');
  });
  beforeEach(async () => {
    mockUser = 'user_alice';
    mockOrg = { orgId: null, orgRole: null, orgSlug: null };
    id = await createWorkflow('Mine');
  });
  afterAll(() => db.$disconnect());

  it('keeps the change of the first of two tabs, and tells the second', async () => {
    const opened = (await now()).revision;
    const first = await saveCanvas(id, steps('tab 1'), [], [opened]);
    expect(first.status).toBe(200);
    const second = await saveCanvas(id, steps('tab 2'), [], [opened]);
    expect([second.status, second.body.error]).toEqual([409, expect.stringContaining('changed somewhere else')]);
    expect(await textNow()).toBe('tab 1');
    expect((await saveCanvas(id, steps('tab 1 again'), [], [first.revision])).status).toBe(200);
    // On purpose it can still be replaced.
    expect((await saveCanvas(id, steps('tab 2 wins'), [], null)).status).toBe(200);
    expect(await now()).toEqual(expect.objectContaining({ nodes: steps('tab 2 wins'), undo: null }));
  });

  it('knows its own save again when the answer to it was lost, and refuses it when it comes late', async () => {
    const opened = (await now()).revision;
    const lost = await saveCanvas(id, steps('one'), [], [opened]); // the browser never hears this
    const next = await saveCanvas(id, steps('two'), [], [opened, lost.revision]);
    expect(next.status).toBe(200);
    expect((await saveCanvas(id, steps('one'), [], [opened])).status).toBe(409);
    expect(await textNow()).toBe('two');
  });

  it('lets one of two saves at the same moment win', async () => {
    const opened = (await now()).revision;
    const answers = await Promise.all(['x', 'y', 'z'].map((text) => saveCanvas(id, steps(text), [], [opened])));
    expect(answers.map((item) => item.status).sort()).toEqual([200, 409, 409]);
  });

  it('refuses nonsense, strangers and people who are not signed in', async () => {
    const send = (body: string) => PUT(new Request('http://localhost', { method: 'PUT', body }), { params: Promise.resolve({ workflowId: id }) });
    expect((await send('{')).status).toBe(400);
    expect((await send('null')).status).toBe(422);
    expect((await send(JSON.stringify({ nodes: [], edges: [], revision: 'x' }))).status).toBe(422);
    expect((await saveCanvas(id, [{ data: {} }], [])).status).toBe(422);
    const large = await saveCanvas(id, steps('x'.repeat(4_300_000)), []);
    expect([large.status, large.body.error]).toEqual([413, expect.stringContaining('too big')]);
    mockUser = 'user_bob';
    expect((await saveCanvas(id, [], [])).status).toBe(404);
    mockUser = null;
    expect((await saveCanvas(id, [], [])).status).toBe(401);
    expect((await now()).revision).toBe('first');
  });
});
