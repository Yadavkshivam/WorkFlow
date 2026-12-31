/**
 * @jest-environment node
 *
 * The guided "Create" screen end to end: describe a problem, practise, change
 * it, undo, publish, against a real Postgres with the mock AI provider.
 *   TEST_DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx jest --runInBand builder.integration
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

import { db } from '@/lib/db';
import { getActiveWorkspace } from '@/lib/auth/workspace';
import { describeProblem, publishFromBuilder, undoChange } from '@/actions/builder';
import { loadAppRecords, publishWorkflowApp } from '@/actions/apps';
import { renameWorkflow } from '@/actions/workflow';
import { saveCanvas } from '@/test-utils/save-canvas';
import * as assistant from '@/integrations/ai/workflow-assistant';
import { POST as startPractice } from '@/app/api/builder/[workflowId]/runs/route';
import { GET as practiceStatus } from '@/app/api/builder/runs/[runId]/route';
import { POST as startAppRun } from '@/app/api/apps/[appId]/runs/route';
import { GET as appRunStatus } from '@/app/api/apps/runs/[runId]/route';
import { getBuilderView } from '@/modules/apps/builder';
import { listApiApps, listSidebarApps } from '@/modules/apps/service';
import type { WorkflowSpec } from '@/modules/apps/assistant-spec';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL) ? describe : describe.skip;

const asAlice = () => (mockSession = { userId: 'user_alice', orgId: null, orgRole: null, orgSlug: null });
const asBob = () => (mockSession = { userId: 'user_bob', orgId: null, orgRole: null, orgSlug: null });
const ORG = { orgId: 'org_builder', orgSlug: 'builder' };
const asMember = () => (mockSession = { userId: 'user_erin', orgId: ORG.orgId, orgRole: 'org:member', orgSlug: ORG.orgSlug });
const asViewer = () => (mockSession = { userId: 'user_frank', orgId: ORG.orgId, orgRole: 'org:viewer', orgSlug: ORG.orgSlug });

const params = <T,>(value: T) => ({ params: Promise.resolve(value) });
const ok = <T,>(result: { ok: boolean; data?: T; error?: string }) => {
  if (!result.ok) throw new Error(`Action failed: ${result.error}`);
  return result.data as T;
};
const practise = (workflowId: string, inputs: unknown) =>
  startPractice(new Request('http://localhost', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inputs }) }), params({ workflowId }));

async function finished(runId: string) {
  for (let i = 0; i < 200; i += 1) {
    const { run } = await (await practiceStatus(new Request('http://localhost'), params({ runId }))).json();
    if (run && run.status !== 'running') return run;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('run did not finish');
}

describeDb('guided Create screen', () => {
  let workflowId: string;
  let firstRunId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.AI_PROVIDER = 'mock';
    delete process.env.TRIGGER_PROJECT_REF;
    await db.$executeRawUnsafe('TRUNCATE "WorkflowApp", "WorkflowAppVersion", "WorkflowRun", "Workflow", "AuditLog", "Member", "Workspace" CASCADE');
  });
  afterAll(async () => {
    delete process.env.AI_PROVIDER;
    await db.$disconnect();
  });

  it('builds and saves a workflow from a description', async () => {
    asAlice();
    const { view, summary } = ok(await describeProblem({ request: 'Rewrite my sentence in a professional style' }));
    workflowId = view.workflowId;
    expect(summary).toBeTruthy();
    expect(view.fields).toHaveLength(1);
    expect(view.steps).toEqual([expect.objectContaining({ does: 'AI reads it and works out the answer' })]);
    expect(view.problems).toEqual([]);
    expect(view.published).toBeNull();
    expect(await db.workflow.count()).toBe(1);
    expect(await db.auditLog.count({ where: { action: 'workflow.created_from_description', targetId: workflowId } })).toBe(1);
  });

  it('leaves nothing behind when the AI fails', async () => {
    asAlice();
    jest.mocked(assistant.getWorkflowAssistant).mockReturnValueOnce({ name: 'broken', design: async () => { throw new Error('boom'); } });
    expect(await describeProblem({ request: 'Something that fails' })).toEqual({ ok: false, error: 'Something went wrong. Please try again.' });
    expect(await db.workflow.count()).toBe(1);
  });

  it('practises on real input before it is published', async () => {
    asAlice();
    const missing = await practise(workflowId, {});
    expect(missing.status).toBe(422);
    expect(Object.keys((await missing.json()).fieldErrors)).toEqual(['details']);

    const response = await practise(workflowId, { details: 'i want leave tomorrow' });
    expect(response.status).toBe(200);
    firstRunId = (await response.json()).runId;
    const run = await finished(firstRunId);
    expect(run.status).toBe('success');
    expect(run.result).toEqual(expect.objectContaining({ summary: expect.any(String) }));
    // A practice run is not an app run.
    expect((await appRunStatus(new Request('http://localhost'), params({ runId: firstRunId }))).status).toBe(404);
  });

  it('changes it from plain feedback, shows the AI the last try, and can undo', async () => {
    asAlice();
    const { workspace } = await getActiveWorkspace();
    const before = await getBuilderView(workspace.id, workflowId);
    const mock = assistant.getWorkflowAssistant();
    const design = jest.fn(mock.design.bind(mock));
    jest.mocked(assistant.getWorkflowAssistant).mockReturnValueOnce({ name: 'spy', design });

    const { view } = ok(await describeProblem({ workflowId, request: 'Also save each result', history: ['Rewrite my sentence'], lastRunId: firstRunId }));
    expect(view.steps.map((step) => step.does)).toContain('Saves the result');
    expect(design.mock.calls[0][0]).toEqual(expect.objectContaining({ guided: true, lastRun: expect.stringContaining('i want leave tomorrow') }));

    // Practice never writes records.
    const run = await finished((await (await practise(workflowId, { details: 'hello' })).json()).runId);
    expect(run.status).toBe('success');
    expect(await db.appRecord.count({ where: { workflowId } })).toBe(0);

    const undone = ok(await undoChange(workflowId, view.revision));
    expect(undone.steps).toEqual(before.steps);
    expect(undone).toEqual({ ...before, revision: expect.any(String) });
    expect(await undoChange(workflowId, undone.revision)).toEqual({ ok: false, error: expect.stringContaining('nothing to undo') });
  });

  it('never undoes or publishes work the person has not seen (BUG-5)', async () => {
    asAlice();
    const nodesOf = async (id: string) => (await db.workflow.findUniqueOrThrow({ where: { id } })).nodes;
    const elsewhere = { ok: false, error: expect.stringContaining('changed somewhere else') };
    const { view: made } = ok(await describeProblem({ request: 'Rewrite my sentence' }));
    const tab1 = ok(await describeProblem({ workflowId: made.workflowId, request: 'Also save each result' })).view;
    ok(await describeProblem({ workflowId: made.workflowId, request: 'Add a review before saving' })); // tab 2
    const newest = await nodesOf(made.workflowId);
    expect(await undoChange(made.workflowId, tab1.revision)).toEqual(elsewhere);
    expect(await publishFromBuilder(made.workflowId, { name: 'Old', revision: tab1.revision })).toEqual(elsewhere);
    expect(await nodesOf(made.workflowId)).toEqual(newest);

    // The same for a change on the canvas.
    const { workspace } = await getActiveWorkspace();
    const seen = await getBuilderView(workspace.id, made.workflowId);
    expect((await saveCanvas(made.workflowId, newest, [])).status).toBe(200);
    expect(await undoChange(made.workflowId, seen.revision)).toEqual(elsewhere);
    expect(await nodesOf(made.workflowId)).toEqual(newest);
  });

  it('does not overwrite an edit made elsewhere while the AI was working', async () => {
    asAlice();
    const mock = assistant.getWorkflowAssistant();
    jest.mocked(assistant.getWorkflowAssistant).mockReturnValueOnce({
      name: 'slow',
      design: async (input) => {
        await db.workflow.update({ where: { id: workflowId }, data: { name: 'Renamed on the canvas' } });
        return mock.design(input);
      },
    });
    const result = await describeProblem({ workflowId, request: 'Also save each result' });
    expect(result).toEqual({ ok: false, error: expect.stringContaining('changed somewhere else') });
  });

  it('publishes to the sidebar and, when asked, to API keys', async () => {
    asAlice();
    const { workspace } = await getActiveWorkspace();
    const quiet = ok(await publishFromBuilder(workflowId, { name: 'Rewriter', description: 'x'.repeat(900), apiEnabled: false }) as any) as any;
    expect(quiet.published).toEqual({ slug: 'rewriter', name: 'Rewriter', apiEnabled: false });
    expect((await listSidebarApps(workspace.id)).map((app) => app.name)).toEqual(['Rewriter']);
    expect(await listApiApps(workspace.id)).toEqual([]);

    const open = ok(await publishFromBuilder(workflowId, { name: 'Rewriter', description: '', apiEnabled: true }) as any) as any;
    expect(open.published.apiEnabled).toBe(true);
    expect((await listApiApps(workspace.id)).map((app) => app.slug)).toEqual(['rewriter']);
  });

  it('asks before publishing a form that people already use differently', async () => {
    asAlice();
    const spec: WorkflowSpec = {
      name: 'Rewriter', summary: '',
      inputs: [{ name: 'sentence', label: 'वाक्य', type: 'long_text', required: true, options: [], helpText: '' }],
      steps: [{ id: 'analyse', type: 'aiStructuredNode', label: 'Rewrite', instruction: 'Rewrite it', outputFields: [{ name: 'answer', type: 'text', description: '' }], template: '', prompt: '', systemPrompt: '', calculations: [], conditionLeft: '', conditionOperator: 'equals', conditionRight: '', httpMethod: 'GET', httpUrl: '', httpHeaders: '', httpBody: '', reviewTitle: '', reviewInstructions: '', collection: '' }],
      connections: [{ from: 'inputs', fromHandle: 'sentence', to: 'analyse' }, { from: 'analyse', fromHandle: 'Result', to: 'result' }],
    };
    jest.mocked(assistant.getWorkflowAssistant).mockReturnValueOnce({ name: 'fixed', design: async () => ({ spec, model: 'fixed' }) });
    const { view } = ok(await describeProblem({ workflowId, request: 'Ask for a sentence in Hindi' }));
    expect(view.fields[0].label).toBe('वाक्य');
    const blocked = await publishFromBuilder(workflowId, { name: 'Rewriter', description: '', apiEnabled: false });
    expect(blocked).toEqual({ ok: false, breaking: expect.any(Array) });
    expect((await publishFromBuilder(workflowId, { name: 'Rewriter', description: '', apiEnabled: false, acknowledgeBreaking: true })).ok).toBe(true);
  });

  it('turns a photo of +40 and -60 into exactly -20, in practice and when published', async () => {
    asAlice();
    const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const { view } = ok(await describeProblem({ request: 'I take a photo of my notes. Plus is earned, minus is spent. Tell me my total profit or loss' }));
    expect(view.problems).toEqual([]);
    expect(view.fields).toEqual([expect.objectContaining({ name: 'photo', type: 'image' })]);
    expect(view.steps.map((step) => step.does)).toEqual(['AI reads the file or photo', 'Works out the numbers exactly']);

    const tried = await finished((await (await practise(view.workflowId, { photo: PHOTO })).json()).runId);
    expect(tried).toEqual(expect.objectContaining({ status: 'success', result: { numbers: ['+40', '-60'], total: -20 } }));
    expect(Object.keys(tried.result)).toEqual(['numbers', 'total']); // what was read before what was made of it (BUG-8)

    const published = ok(await publishFromBuilder(view.workflowId, { name: 'Profit', description: '', apiEnabled: false }) as any) as any;
    expect(published.published.slug).toBe('profit');
    expect(published.name).toBe('Profit'); // the workflow is called the same
    const app = await db.workflowApp.findFirstOrThrow({ where: { workflowId: view.workflowId } });
    const started = await startAppRun(new Request('http://localhost', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inputs: { photo: PHOTO } }) }), params({ appId: app.id }));
    const { runId } = await started.json();
    for (let i = 0; i < 100 && (await db.workflowRun.findUniqueOrThrow({ where: { id: runId } })).status === 'running'; i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
    const { run } = await (await appRunStatus(new Request('http://localhost'), params({ runId }))).json();
    expect(run).toEqual(expect.objectContaining({ status: 'success', result: { numbers: ['+40', '-60'], total: -20 } }));
  });

  it('gives a workflow and its tool one name, unless somebody renamed the workflow', async () => {
    asAlice();
    const { view } = ok(await describeProblem({ request: 'Summarise my meeting notes' }));
    const nameOf = async () => (await db.workflow.findUniqueOrThrow({ where: { id: view.workflowId } })).name;
    const publish = async (name: string) => expect((await publishWorkflowApp(view.workflowId, { name })).ok).toBe(true);
    await publish('Notes');
    expect(await nameOf()).toBe('Notes');
    await publish('Meeting notes');
    expect(await nameOf()).toBe('Meeting notes');
    await renameWorkflow(view.workflowId, 'Notes, with the new model');
    await publish('Summaries');
    expect(await nameOf()).toBe('Notes, with the new model');
    ok(await publishFromBuilder(view.workflowId, { name: 'Summary', description: '', apiEnabled: false }) as any);
    expect(await nameOf()).toBe('Summary');
  });

  it('keeps the explanation with the draft and publishes it as the description (BUG-6)', async () => {
    asAlice();
    const { workspace } = await getActiveWorkspace();
    const { view: made, summary } = ok(await describeProblem({ request: 'Rewrite my sentence' }));
    const opened = () => getBuilderView(workspace.id, made.workflowId);
    const description = async () => (await db.workflowApp.findUniqueOrThrow({ where: { workflowId: made.workflowId } })).description;
    const publish = async (extra: object = {}) => ok(await publishFromBuilder(made.workflowId, { name: 'Rewriter', ...extra }) as any);
    expect(summary).toBeTruthy();
    expect((await opened()).summary).toBe(summary);
    await publish();
    expect(await description()).toBe(summary);

    // A description somebody chose stays until the AI explains it anew.
    expect((await publishWorkflowApp(made.workflowId, { name: 'Rewriter', description: 'By hand' })).ok).toBe(true);
    await publish();
    expect(await description()).toBe('By hand');
    const changed = ok(await describeProblem({ workflowId: made.workflowId, request: 'Also save each result' }));
    expect(changed.summary).not.toBe(summary);
    expect((await opened()).summary).toBe(changed.summary);
    ok(await undoChange(made.workflowId, changed.view.revision));
    expect((await opened()).summary).toBe(summary);
    await publish();
    expect(await description()).toBe('By hand');
    ok(await describeProblem({ workflowId: made.workflowId, request: 'Also save each result' }));
    await publish();
    expect(await description()).toBe(changed.summary);
  });

  it('keeps other workspaces and viewers out', async () => {
    asBob();
    expect(await describeProblem({ workflowId, request: 'Change it please' })).toEqual({ ok: false, error: 'Workflow not found.' });
    expect(await undoChange(workflowId, 'first')).toEqual({ ok: false, error: 'Workflow not found.' });
    expect((await practise(workflowId, { details: 'x' })).status).toBe(404);
    expect((await practiceStatus(new Request('http://localhost'), params({ runId: firstRunId }))).status).toBe(404);

    asViewer();
    expect((await describeProblem({ request: 'Build something' })).ok).toBe(false);
    expect((await practise(workflowId, {})).status).toBe(403);
  });

  it('lets an Operator publish but not open it to API keys', async () => {
    asMember();
    const { view } = ok(await describeProblem({ request: 'Summarise my notes' }));
    const result = ok(await publishFromBuilder(view.workflowId, { name: 'Notes', description: '', apiEnabled: true }) as any) as any;
    expect(result.published).toEqual({ slug: 'notes', name: 'Notes', apiEnabled: false });
    expect(ok(await loadAppRecords((await db.workflowApp.findFirstOrThrow({ where: { workflowId: view.workflowId } })).id))).toEqual([]);
  });

  it('solves a photo problem from description to answer on Groq', async () => {
    asAlice();
    const blank = { instruction: '', outputFields: [], template: '', prompt: '', systemPrompt: '', calculations: [], conditionLeft: '', conditionOperator: 'equals', conditionRight: '', httpMethod: 'GET', httpUrl: '', httpHeaders: '', httpBody: '', reviewTitle: '', reviewInstructions: '', collection: '' };
    const spec = {
      name: 'Profit', summary: 'Adds up your photo.',
      inputs: [{ name: 'photo', label: 'Photo', type: 'image', required: true, options: [], helpText: '' }],
      steps: [{ ...blank, id: 'read', type: 'extractNode', label: 'Read the numbers', instruction: '+ is earned, - is spent', outputFields: [{ name: 'numbers_read', type: 'list', description: '' }, { name: 'total', type: 'number', description: '' }] }],
      connections: [{ from: 'inputs', fromHandle: 'photo', to: 'read' }, { from: 'read', fromHandle: 'Result', to: 'result' }],
    };
    const realFetch = global.fetch;
    const calls: { model: string; messages: { content: unknown }[] }[] = [];
    process.env.AI_PROVIDER = 'groq';
    process.env.GROQ_API_KEY = 'gsk_test';
    global.fetch = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push(body);
      const content = calls.length === 1 ? spec : { numbers_read: ['+40', '-60'], total: -20 };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) }, finish_reason: 'stop' }] }), { status: 200 });
    }) as typeof fetch;
    try {
      const { view } = ok(await describeProblem({ request: 'Plus means earned, minus means spent. Tell me my profit or loss from a photo.' }));
      expect(view.steps).toEqual([{ id: 'read', label: 'Read the numbers', does: 'AI reads the file or photo' }]);
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      const run = await finished((await (await practise(view.workflowId, { photo: `data:image/png;base64,${png}` })).json()).runId);
      expect(run.error).toBeNull();
      expect(run.result).toEqual({ numbers_read: ['+40', '-60'], total: -20 });
      expect(calls[1].model).toBe('qwen/qwen3.8-27b');
      expect(calls[1].messages[1].content).toEqual([expect.objectContaining({ type: 'text' }), expect.objectContaining({ type: 'image_url' })]);
    } finally {
      global.fetch = realFetch;
      process.env.AI_PROVIDER = 'mock';
      delete process.env.GROQ_API_KEY;
    }
  });
});
