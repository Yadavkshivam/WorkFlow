/**
 * @jest-environment node
 *
 * Creating and improving tools from the Chrome extension: /api/public/builder,
 * against a real Postgres with the mock AI provider.
 *   TEST_DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx jest --runInBand chrome-builder.integration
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
jest.mock('@/integrations/ai/workflow-assistant', () => {
  const actual = jest.requireActual('@/integrations/ai/workflow-assistant');
  return { ...actual, getWorkflowAssistant: jest.fn(actual.getWorkflowAssistant) };
});

import { randomUUID } from 'node:crypto';
import { db } from '@/lib/db';
import { getActiveWorkspace } from '@/lib/auth/workspace';
import { IN_PROGRESS_LEASE_MS } from '@/lib/idempotency';
import { addApiKey } from '@/actions/apps';
import { saveCanvas } from '@/test-utils/save-canvas';
import { ExtractionError } from '@/integrations/ai/errors';
import * as assistant from '@/integrations/ai/workflow-assistant';
import { newKey } from '@/modules/apps/api-keys';
import { POST as describeRoute } from '@/app/api/public/builder/route';
import { GET as viewRoute } from '@/app/api/public/builder/[workflowId]/route';
import { POST as undoRoute } from '@/app/api/public/builder/[workflowId]/undo/route';
import { POST as publishRoute } from '@/app/api/public/builder/[workflowId]/publish/route';
import { POST as tryRoute } from '@/app/api/public/builder/[workflowId]/runs/route';
import { GET as tryStatusRoute } from '@/app/api/public/builder/runs/[runId]/route';
import { GET as publicApps } from '@/app/api/public/apps/route';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL) ? describe : describe.skip;

/** Signs in and connects that person's Chrome. Returns its key. */
async function chromeOf(userId: string, orgRole?: string) {
  mockSession = { userId, orgId: orgRole ? 'org_cb' : null, orgRole: orgRole ?? null, orgSlug: orgRole ? 'cb' : null };
  const { workspace } = await getActiveWorkspace();
  await db.workspace.update({ where: { id: workspace.id }, data: { plan: 'growth', planStatus: 'active' } }); // room for a team
  const { key, ...stored } = newKey();
  await db.workspaceApiKey.create({ data: { workspaceId: workspace.id, userId, name: 'Chrome', createdById: userId, ...stored } });
  return key;
}

const post = (key: string, body: unknown, idempotencyKey: string = randomUUID()) =>
  new Request('http://localhost/api/public/builder', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(body) });
const get = (key: string) => new Request('http://localhost', { headers: { Authorization: `Bearer ${key}` } });
const params = <T,>(value: T) => ({ params: Promise.resolve(value) });

const describeIt = (key: string, body: unknown, idempotencyKey?: string) => describeRoute(post(key, body, idempotencyKey));
const view = (key: string, workflowId: string) => viewRoute(get(key), params({ workflowId }));
/** The version on the screen: the newest, as when the draft was just opened, unless a test says otherwise. */
const revisionOf = async (workflowId: string) => (await db.workflow.findUnique({ where: { id: workflowId }, select: { revision: true } }))?.revision ?? 'none';
const undo = async (key: string, workflowId: string, idempotencyKey?: string, revision?: string) =>
  undoRoute(post(key, { revision: revision ?? (await revisionOf(workflowId)) }, idempotencyKey), params({ workflowId }));
const publish = async (key: string, workflowId: string, body: object) => publishRoute(post(key, { revision: await revisionOf(workflowId), ...body }), params({ workflowId }));
const tryIt = (key: string, workflowId: string, inputs: unknown, idempotencyKey?: string) => tryRoute(post(key, { inputs }, idempotencyKey), params({ workflowId }));
const tryStatus = (key: string, runId: string) => tryStatusRoute(get(key), params({ runId }));

const answer = async (response: Response, status = 200) => {
  const body = await response.json();
  expect([response.status, body]).toEqual([status, expect.anything()]);
  return body;
};
async function finished(key: string, runId: string) {
  for (let i = 0; i < 200; i += 1) {
    const run = await answer(await tryStatus(key, runId));
    if (run.status !== 'running') return run;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('run did not finish');
}
/** Counts what the AI is asked, and can change its answers. */
function watchAi(before: () => unknown = () => undefined) {
  const mock = assistant.getWorkflowAssistant();
  const design = jest.fn(async (input: Parameters<typeof mock.design>[0]) => {
    await before();
    return mock.design(input);
  });
  jest.mocked(assistant.getWorkflowAssistant).mockReturnValue({ name: 'watched', design });
  return design;
}

describeDb('creating tools from the Chrome extension', () => {
  beforeAll(async () => {
    process.env.AI_PROVIDER = 'mock';
    delete process.env.TRIGGER_PROJECT_REF;
    await db.$executeRawUnsafe('TRUNCATE "WorkflowApp", "WorkflowAppVersion", "WorkflowRun", "Workflow", "AuditLog", "Member", "Workspace" CASCADE');
  });
  afterEach(() => {
    jest.mocked(assistant.getWorkflowAssistant).mockImplementation(jest.requireActual('@/integrations/ai/workflow-assistant').getWorkflowAssistant);
  });
  afterAll(async () => {
    delete process.env.AI_PROVIDER;
    await db.$disconnect();
  });

  it('goes from a description to a published tool, with a try, a change and an undo', async () => {
    const key = await chromeOf('user_ann');
    const made = await answer(await describeIt(key, { request: 'Rewrite my sentence in a professional style' }));
    expect(made.summary).toBeTruthy();
    expect(made.view).toEqual(expect.objectContaining({ fields: [expect.objectContaining({ name: 'details' })], problems: [], published: null, canUndo: false }));
    expect(made.view.graph).toBeUndefined();
    expect(made.view.summary).toBe(made.summary);
    const { workflowId } = made.view;
    expect(await db.auditLog.count({ where: { action: 'workflow.created_from_description', targetId: workflowId, actorId: 'user_ann' } })).toBe(1);

    expect((await answer(await tryIt(key, workflowId, {}), 422)).fieldErrors).toEqual({ details: expect.any(String) });
    const { runId } = await answer(await tryIt(key, workflowId, { details: 'i want leave' }), 202);
    expect(await finished(key, runId)).toEqual({ runId, status: 'success', result: expect.objectContaining({ summary: expect.any(String) }), error: null });

    const design = watchAi();
    const changed = await answer(await describeIt(key, { workflowId, request: 'Also save each result', history: ['Rewrite my sentence'], lastRunId: runId }));
    expect(design).toHaveBeenCalledWith(expect.objectContaining({ guided: true, history: ['Rewrite my sentence'], lastRun: expect.stringContaining('i want leave') }));
    expect(changed.view.steps).toHaveLength(made.view.steps.length + 1);
    expect(changed.view.canUndo).toBe(true);
    const undone = await answer(await undo(key, workflowId));
    expect(undone.view).toEqual({ ...made.view, revision: expect.any(String) });
    expect((await answer(await undo(key, workflowId), 422)).error).toContain('nothing to undo');

    const published = await answer(await publish(key, workflowId, { name: 'Rewriter', description: made.summary }));
    expect(published.view.published).toEqual({ slug: 'rewriter', name: 'Rewriter', apiEnabled: false });
    expect((await answer(await publicApps(get(key)))).apps).toEqual([expect.objectContaining({ slug: 'rewriter', workflowId })]);
    expect((await answer(await publish(key, workflowId, { name: ' ' }), 422)).error).toBe('Give the app a name.');
    expect((await answer(await publish(key, workflowId, { name: 'Re\u0000writer' }))).view.published.name).toBe('Rewriter'); // BUG-9
  });

  it('asks before changing a form people use, and keeps what else was chosen for the tool', async () => {
    const key = await chromeOf('user_ann');
    const { view: made } = await answer(await describeIt(key, { request: 'Summarise my notes' }));
    await answer(await publish(key, made.workflowId, { name: 'Notes', description: 'Short notes' }));
    await db.workflowApp.update({ where: { workflowId: made.workflowId }, data: { icon: 'file-text', layout: 'list_detail', apiEnabled: true } });
    const nodes = (await db.workflow.findUniqueOrThrow({ where: { id: made.workflowId } })).nodes as { type: string; data: { fields?: { name: string }[] } }[];
    const inputs = nodes.find((node) => node.type === 'requestInputs')!;
    inputs.data.fields!.push({ name: 'tone', label: 'Tone', type: 'text', required: true } as never);
    await db.workflow.update({ where: { id: made.workflowId }, data: { nodes: nodes as never } });

    expect(await answer(await publish(key, made.workflowId, { name: 'Better notes' }))).toEqual({ breaking: ['New required input "tone".'] });
    const { view: after } = await answer(await publish(key, made.workflowId, { name: 'Better notes', acknowledgeBreaking: true }));
    expect(after.published).toEqual({ slug: 'notes', name: 'Better notes', apiEnabled: true });
    expect(await db.workflowApp.findUniqueOrThrow({ where: { workflowId: made.workflowId } })).toEqual(expect.objectContaining({ icon: 'file-text', layout: 'list_detail', description: 'Short notes' }));
  });

  it('never hands out the secrets of a tool', async () => {
    const key = await chromeOf('user_ann');
    const { workspace } = await getActiveWorkspace();
    const secret = 'sk-very-secret-123456789012345';
    const http = { id: 'http', type: 'httpNode', position: { x: 400, y: 260 }, data: { label: 'Send it', method: 'POST', url: `https://api.example.com/x?token=${secret}`, headers: `Authorization: Bearer ${secret}`, body: '{}' } };
    const nodes = [
      { id: 'request-inputs', type: 'requestInputs', position: { x: 0, y: 0 }, data: { fields: [{ id: 'note', name: 'note', label: 'Note', type: 'text_field', value: secret }] } },
      http,
      { id: 'response', type: 'responseNode', position: { x: 800, y: 0 }, data: {} },
    ];
    const workflow = await db.workflow.create({ data: { workspaceId: workspace.id, userId: 'user_ann', name: 'Sender', nodes, edges: [{ id: 'e', source: 'http', target: 'response' }] } });
    const answers = [
      await answer(await view(key, workflow.id)),
      await answer(await describeIt(key, { workflowId: workflow.id, request: 'Also save each result' })),
      await answer(await undo(key, workflow.id)),
      await answer(await publish(key, workflow.id, { name: 'Sender' })),
    ];
    expect(JSON.stringify(answers)).not.toContain(secret);
    expect(answers[0].view.steps).toEqual([expect.objectContaining({ label: 'Send it' })]);
    // Undo brought the step back as it was, secrets included.
    expect((await db.workflow.findUniqueOrThrow({ where: { id: workflow.id } })).nodes).toEqual(nodes);
  });

  it('undo is gone once the tool was changed on the website', async () => {
    const key = await chromeOf('user_ann');
    const { view: made } = await answer(await describeIt(key, { request: 'Summarise my notes' }));
    await answer(await describeIt(key, { workflowId: made.workflowId, request: 'Also save each result' }));
    const saved = await db.workflow.findUniqueOrThrow({ where: { id: made.workflowId } });
    expect((await saveCanvas(made.workflowId, saved.nodes, saved.edges)).status).toBe(200);
    expect((await answer(await view(key, made.workflowId))).view.canUndo).toBe(false);
    expect((await undo(key, made.workflowId)).status).toBe(422);
  });

  it('neither publishes nor takes back what the person has not seen (R-4)', async () => {
    const key = await chromeOf('user_ann');
    const { view: seen } = await answer(await describeIt(key, { request: 'Summarise my notes' }));
    const { view: later } = await answer(await describeIt(key, { workflowId: seen.workflowId, request: 'Also save each result' })); // a colleague, on the website
    const before = await db.workflow.findUniqueOrThrow({ where: { id: seen.workflowId } });
    const changed = { error: expect.stringContaining('changed somewhere else'), changed: true };
    expect(await answer(await publish(key, seen.workflowId, { name: 'Mine', revision: seen.revision }), 422)).toEqual(changed);
    expect(await answer(await undo(key, seen.workflowId, undefined, seen.revision), 422)).toEqual(changed);
    // Not saying which version it is does not get around it.
    expect((await publish(key, seen.workflowId, { name: 'Mine', revision: undefined })).status).toBe(422);
    expect((await undoRoute(post(key, {}), params({ workflowId: seen.workflowId }))).status).toBe(422);
    expect(await db.workflow.findUniqueOrThrow({ where: { id: seen.workflowId } })).toEqual(before);
    expect(await db.workflowApp.count({ where: { workflowId: seen.workflowId } })).toBe(0);

    // The newer version opened, and the explanation of the AI that belongs to it is published.
    await answer(await publish(key, seen.workflowId, { name: 'Mine', revision: later.revision }));
    expect((await db.workflowApp.findUniqueOrThrow({ where: { workflowId: seen.workflowId } })).description).toBe(later.summary);
  });

  describe('who may', () => {
    let workflowId: string;
    let runId: string;
    const everything = (key: string): [string, () => Promise<Response>][] => [
      ['open', () => view(key, workflowId)],
      ['change', () => describeIt(key, { workflowId, request: 'Change it please' })],
      ['undo', () => undo(key, workflowId)],
      ['try', () => tryIt(key, workflowId, { details: 'x' })],
      ['see a try', () => tryStatus(key, runId)],
      ['publish', () => publish(key, workflowId, { name: 'Mine' })],
    ];

    beforeAll(async () => {
      const key = await chromeOf('user_owner', 'org:member');
      workflowId = (await answer(await describeIt(key, { request: 'Summarise my notes' }))).view.workflowId;
      runId = (await answer(await tryIt(key, workflowId, { details: 'x' }), 202)).runId;
      await finished(key, runId);
      for (const [name, act] of everything(key).slice(0, 2)) expect([name, (await act()).status]).toEqual([name, 200]);
    });

    it.each([
      ['a workspace API key', 403, async () => (await chromeOf('user_admin', 'org:admin'), ((await addApiKey('Zapier')) as { data: { key: string } }).data.key)],
      ['no key', 401, async () => 'nfk_nothing'],
      ['another workspace', 404, () => chromeOf('user_stranger')],
      [
        'someone who became a Viewer',
        401,
        async () => {
          const key = await chromeOf('user_viewer', 'org:member');
          await db.member.updateMany({ where: { clerkUserId: 'user_viewer' }, data: { role: 'VIEWER' } });
          return key;
        },
      ],
      [
        'someone who left',
        401,
        async () => {
          const key = await chromeOf('user_left', 'org:member');
          await db.member.deleteMany({ where: { clerkUserId: 'user_left' } });
          return key;
        },
      ],
    ] as [string, number, () => Promise<string>][])('not %s', async (_who, status, keyOf) => {
      const key = await keyOf();
      const before = await db.workflow.findUniqueOrThrow({ where: { id: workflowId } });
      for (const [name, act] of everything(key)) expect([name, (await act()).status]).toEqual([name, status]);
      if (status !== 404) expect((await describeIt(key, { request: 'Build something new' })).status).toBe(status);
      expect(await db.workflow.findUniqueOrThrow({ where: { id: workflowId } })).toEqual(before);
    });
  });

  describe('asked again with the same key, after a closed panel or a lost answer', () => {
    it('gets the same draft, without asking the AI twice', async () => {
      const key = await chromeOf('user_twice');
      let release = () => {};
      const slow = new Promise<void>((resolve) => (release = resolve));
      const design = watchAi(() => slow);
      const first = describeIt(key, { request: 'Summarise my notes' }, 'press-1');
      while (design.mock.calls.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
      expect((await describeIt(key, { request: 'Summarise my notes' }, 'press-1')).status).toBe(409);
      release();
      const made = await answer(await first);
      expect(await answer(await describeIt(key, { request: 'Summarise my notes' }, 'press-1'))).toEqual(made);
      expect(design).toHaveBeenCalledTimes(1);

      // The server died after saving the draft, before it wrote down its answer.
      await db.idempotencyKey.updateMany({ where: { key: 'press-1' }, data: { responseStatus: null, createdAt: new Date(Date.now() - IN_PROGRESS_LEASE_MS - 1000) } });
      const again = await answer(await describeIt(key, { request: 'Summarise my notes' }, 'press-1'));
      expect(again).toEqual(made);
      expect(design).toHaveBeenCalledTimes(1);
      expect(await db.workflow.count({ where: { userId: 'user_twice' } })).toBe(1);
      // Another person's request with the same key is another request.
      const other = await chromeOf('user_other');
      expect((await answer(await describeIt(other, { request: 'Summarise my notes' }, 'press-1'))).view.workflowId).not.toBe(made.view.workflowId);
    });

    it('changes and undoes a draft once, also when the server died after saving it', async () => {
      const key = await chromeOf('user_twice');
      const crashed = (name: string) => db.idempotencyKey.updateMany({ where: { key: name }, data: { responseStatus: null, createdAt: new Date(Date.now() - IN_PROGRESS_LEASE_MS - 1000) } });
      const { view: made } = await answer(await describeIt(key, { request: 'Summarise my notes' }));
      const saved = () => db.workflow.findUniqueOrThrow({ where: { id: made.workflowId }, select: { nodes: true, edges: true, undo: true } });
      const original = await saved();

      const design = watchAi();
      const change = { workflowId: made.workflowId, request: 'Also save each result' };
      const changed = await answer(await describeIt(key, change, 'change-1'));
      const after = await saved();
      await crashed('change-1');
      expect(await answer(await describeIt(key, change, 'change-1'))).toEqual(changed);
      expect(design).toHaveBeenCalledTimes(1);
      expect(await saved()).toEqual(after);
      expect(after.undo).toEqual({ nodes: original.nodes, edges: original.edges });

      // The same words again are a new wish.
      await answer(await describeIt(key, change, 'change-2'));
      expect(design).toHaveBeenCalledTimes(2);

      const seen = await revisionOf(made.workflowId);
      const undone = await answer(await undo(key, made.workflowId, 'undo-1', seen));
      const back = await saved();
      expect(back).toEqual({ ...after, undo: null });
      await crashed('undo-1');
      expect(await answer(await undo(key, made.workflowId, 'undo-1', seen))).toEqual(undone);
      expect(await saved()).toEqual(back);
    });

    it('does the work once, also when it was saved and only the answer failed (R-6)', async () => {
      const key = await chromeOf('user_twice');
      const design = watchAi();
      const drop = async (work: () => Promise<Response>, after: () => Promise<boolean>) => {
        const real = db.workflow.findFirst;
        const spy = jest.spyOn(db.workflow, 'findFirst').mockImplementation((async (args: never) => {
          if (await after()) {
            spy.mockRestore();
            throw new Error('connection lost');
          }
          return real.call(db.workflow, args);
        }) as never);
        try {
          expect((await work()).status).toBe(500);
        } finally {
          spy.mockRestore();
        }
      };
      const countOf = () => db.workflow.count({ where: { userId: 'user_twice' } });
      const before = await countOf();
      const make = () => describeIt(key, { request: 'Summarise my notes' }, 'lost-1');
      await drop(make, async () => (await countOf()) > before);
      const { view: made } = await answer(await make());
      expect([await countOf(), design.mock.calls.length]).toEqual([before + 1, 1]);

      const change = () => describeIt(key, { workflowId: made.workflowId, request: 'Also save each result' }, 'lost-2');
      await drop(change, async () => (await revisionOf(made.workflowId)) !== made.revision);
      const { view: changed } = await answer(await change());
      expect([changed.steps.length, design.mock.calls.length]).toEqual([made.steps.length + 1, 2]);
      expect(await db.idempotencyKey.count({ where: { key: { in: ['lost-1', 'lost-2'] } } })).toBe(2);
    });

    it('starts one practice run', async () => {
      const key = await chromeOf('user_twice');
      const { view: made } = await answer(await describeIt(key, { request: 'Summarise my notes' }));
      const [first, second] = [await answer(await tryIt(key, made.workflowId, { details: 'x' }, 'try-1'), 202), await answer(await tryIt(key, made.workflowId, { details: 'x' }, 'try-1'), 202)];
      expect(second).toEqual(first);
      await finished(key, first.runId);
      expect(await db.workflowRun.count({ where: { workflowId: made.workflowId } })).toBe(1);
    });

    it('gets the same no from the AI, but a second chance after a crash', async () => {
      const key = await chromeOf('user_twice');
      const busy = watchAi(() => {
        throw new ExtractionError('The AI provider is busy. Try again in a minute.');
      });
      for (let i = 0; i < 2; i += 1) expect(await answer(await describeIt(key, { request: 'Summarise my notes' }, 'busy'), 422)).toEqual({ error: 'The AI provider is busy. Try again in a minute.' });
      expect(busy).toHaveBeenCalledTimes(1);

      let crashes = 0;
      jest.mocked(assistant.getWorkflowAssistant).mockImplementation(jest.requireActual('@/integrations/ai/workflow-assistant').getWorkflowAssistant);
      watchAi(() => {
        if (crashes++ === 0) throw new Error('boom');
      });
      expect(await answer(await describeIt(key, { request: 'Summarise my notes' }, 'crash'), 500)).toEqual({ error: 'Internal server error' });
      await answer(await describeIt(key, { request: 'Summarise my notes' }, 'crash'));
    });
  });

  it('refuses nonsense', async () => {
    const key = await chromeOf('user_ann');
    for (const body of [{}, { request: 'x' }, { request: 'x'.repeat(5000) }, { request: 'fine', history: Array(20).fill('x') }, []]) expect((await describeIt(key, body)).status).toBe(422);
    expect((await describeRoute(new Request('http://localhost', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: '{' }))).status).toBe(400);
    expect((await describeIt(key, { request: 'x', padding: 'x'.repeat(200_000) })).status).toBe(413);
    expect((await view(key, 'missing')).status).toBe(404);
  });
});
