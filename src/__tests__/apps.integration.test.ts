/**
 * @jest-environment node
 *
 * Published workflow apps: publish, run through the generated form, frozen
 * versions, breaking-change checks, roles and workspace isolation, against a
 * real Postgres with the mock AI provider.
 *   TEST_DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx jest --runInBand apps.integration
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

import { revalidatePath } from 'next/cache';
import { db } from '@/lib/db';
import { executeRun } from '@/lib/execution/run-executor';
import { getActiveWorkspace } from '@/lib/auth/workspace';
import { createWorkflowFromTemplate, publishWorkflowApp, unpublishWorkflowApp, loadPublishState } from '@/actions/apps';
import { deleteWorkflow } from '@/actions/workflow';
import { saveCanvas } from '@/test-utils/save-canvas';
import { POST as startRun, GET as listRuns } from '@/app/api/apps/[appId]/runs/route';
import { GET as getRun } from '@/app/api/apps/runs/[runId]/route';
import { POST as executeCanvas, GET as canvasStatus } from '@/app/api/execute/route';
import { listSidebarApps } from '@/modules/apps/service';
import { POST as decide } from '@/app/api/apps/reviews/[reviewId]/route';
import { POST as retry } from '@/app/api/apps/runs/[runId]/retry/route';
import { POST as publicRun } from '@/app/api/public/apps/[appSlug]/runs/route';
import { GET as publicStatus } from '@/app/api/public/apps/runs/[runId]/route';
import { GET as publicApps } from '@/app/api/public/apps/route';
import { POST as mcp } from '@/app/api/public/mcp/route';
import { GET as cronApps } from '@/app/api/cron/apps/route';
import { addApiKey, addTestCase, loadAppRecords, loadTestCases, saveTriggerSettings } from '@/actions/apps';
import { assistWorkflow } from '@/actions/assistant';
import { createWorkflow } from '@/actions/workflow';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const describeDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL) ? describe : describe.skip;

const asAlice = () => (mockSession = { userId: 'user_alice', orgId: null, orgRole: null, orgSlug: null });
const asBob = () => (mockSession = { userId: 'user_bob', orgId: null, orgRole: null, orgSlug: null });
const ACME = { orgId: 'org_acme_apps', orgSlug: 'acme-apps' };
const asMember = () => (mockSession = { userId: 'user_erin', orgId: ACME.orgId, orgRole: 'org:member', orgSlug: ACME.orgSlug });
const asViewer = () => (mockSession = { userId: 'user_frank', orgId: ACME.orgId, orgRole: 'org:viewer', orgSlug: ACME.orgSlug });

const params = <T,>(value: T) => ({ params: Promise.resolve(value) });
const run = (appId: string, inputs: unknown) =>
  startRun(
    new Request(`http://localhost/api/apps/${appId}/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inputs }) }),
    params({ appId })
  );
const fetchRun = (runId: string) => getRun(new Request(`http://localhost/api/apps/runs/${runId}`), params({ runId }));

const decideReview = (reviewId: string, body: unknown) =>
  decide(new Request(`http://localhost/api/apps/reviews/${reviewId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), params({ reviewId }));

async function waitForRun(runId: string) {
  for (let i = 0; i < 200; i += 1) {
    const response = await fetchRun(runId);
    const body = await response.json();
    if (body.run && body.run.status !== 'running') return body.run;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('run did not finish');
}

const ok = <T,>(result: { ok: boolean; data?: T; error?: string }) => {
  if (!result.ok) throw new Error(`Action failed: ${result.error}`);
  return result.data as T;
};

describeDb('published workflow apps', () => {
  let workflowId: string;
  let appId: string;
  let firstRunId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.AI_PROVIDER = 'mock';
    delete process.env.TRIGGER_PROJECT_REF;
    await db.$executeRawUnsafe('TRUNCATE "WorkflowApp", "WorkflowAppVersion", "WorkflowRun", "Workflow", "AuditLog", "Member", "Workspace" CASCADE');
  });

  afterAll(async () => {
    delete process.env.AI_PROVIDER;
    for (let i = 0; i < 100 && (await db.workflowRun.count({ where: { status: 'running' } })) > 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await db.$disconnect();
  });

  it('publishes a template as a sidebar app with a frozen version', async () => {
    asAlice();
    workflowId = ok(await createWorkflowFromTemplate('support-triage')).workflowId;

    const outcome = await publishWorkflowApp(workflowId, { name: 'Support Triage', description: 'Triage tickets', icon: 'inbox', layout: 'form_result' });
    expect(outcome).toEqual({ ok: true, slug: 'support-triage', version: 1 });

    const { workspace } = await getActiveWorkspace();
    const apps = await listSidebarApps(workspace.id);
    expect(apps).toEqual([expect.objectContaining({ slug: 'support-triage', name: 'Support Triage', icon: 'inbox' })]);
    appId = apps[0].id;

    const version = await db.workflowAppVersion.findFirstOrThrow({ where: { appId } });
    expect(version.inputSchema).toEqual([
      expect.objectContaining({ name: 'ticket', type: 'long_text', required: true }),
      expect.objectContaining({ name: 'customer_plan', type: 'dropdown', options: ['Free', 'Starter', 'Growth', 'Enterprise'] }),
    ]);
    expect(await db.auditLog.count({ where: { action: 'app.published', targetId: appId } })).toBe(1);
  });

  it('validates the form on the server', async () => {
    asAlice();
    const response = await run(appId, { ticket: '   ', customer_plan: 'Platinum' });
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(Object.keys(body.fieldErrors).sort()).toEqual(['customer_plan', 'ticket']);
  });

  it('runs the frozen version and returns the structured result', async () => {
    asAlice();
    const response = await run(appId, { ticket: 'I was charged twice this month.', customer_plan: 'Growth' });
    expect(response.status).toBe(200);
    firstRunId = (await response.json()).runId;

    // The mock AI rates this ticket urgent, so the run waits for a person.
    const paused = await waitForRun(firstRunId);
    expect(paused.status).toBe('waiting');
    expect(paused.reviews).toEqual([expect.objectContaining({ title: 'Check the reply to an urgent ticket' })]);
    const reviewed = { ...paused.reviews[0].value, draft_reply: 'Sorry! We refunded the duplicate charge.' };

    asViewer();
    expect((await decideReview(paused.reviews[0].id, { approved: true })).status).toBe(403);
    asAlice();
    const decision = await decideReview(paused.reviews[0].id, { approved: true, value: reviewed, note: 'fixed tone' });
    expect(await decision.json()).toEqual({ runId: firstRunId, resumed: true });
    expect((await decideReview(paused.reviews[0].id, { approved: true })).status).toBe(409);

    const finished = await waitForRun(firstRunId);
    expect(finished.status).toBe('success');
    expect(finished.result.draft_reply).toBe('Sorry! We refunded the duplicate charge.');
    expect(finished.version).toBe(1);
    expect(finished.inputs).toEqual({ ticket: 'I was charged twice this month.', customer_plan: 'Growth' });
    expect(finished.steps.map((step: { name: string; status: string }) => `${step.name}:${step.status}`)).toEqual([
      'Read the form:success',
      'AI structured output:success',
      'Condition:success',
      'Human review:success',
      'Result:success',
    ]);
    expect(finished.result).toEqual({
      category: expect.any(String),
      urgency: expect.any(Number),
      summary: expect.any(String),
      draft_reply: expect.any(String),
    });

    const history = await (await listRuns(new Request('http://localhost'), params({ appId }))).json();
    expect(history.runs).toEqual([expect.objectContaining({ id: firstRunId, status: 'success', version: 1 })]);
  });

  it('catches breaking input changes and keeps old runs on their version', async () => {
    asAlice();
    const workflow = await db.workflow.findUniqueOrThrow({ where: { id: workflowId } });
    const nodes = (workflow.nodes as any[]).map((node) =>
      node.type === 'requestInputs'
        ? { ...node, data: { fields: node.data.fields.filter((field: any) => field.name !== 'customer_plan') } }
        : node
    );
    await saveCanvas(workflowId, nodes, workflow.edges as any[]);

    const blocked = await publishWorkflowApp(workflowId, { name: 'Support Triage', icon: 'inbox' });
    expect(blocked).toEqual({ ok: false, breaking: ['Input "customer_plan" was removed or renamed.'] });

    const published = await publishWorkflowApp(workflowId, { name: 'Support Triage', icon: 'inbox', acknowledgeBreaking: true });
    expect(published).toEqual({ ok: true, slug: 'support-triage', version: 2 });

    const second = await run(appId, { ticket: 'How do I export?' });
    const secondRun = await waitForRun((await second.json()).runId);
    expect(secondRun).toEqual(expect.objectContaining({ status: 'waiting', version: 2 }));
    // A rejected review ends the run without a result.
    await decideReview(secondRun.reviews[0].id, { approved: false });
    const finished = await waitForRun(secondRun.id);
    expect(finished).toEqual(expect.objectContaining({ status: 'success', version: 2, result: null }));
    expect((await waitForRun(firstRunId)).version).toBe(1);
  });

  it('publishes from the canvas only what is on it (R-4)', async () => {
    asAlice();
    const { workflowId: id } = ok(await createWorkflowFromTemplate('resume-screener'));
    const { nodes, edges } = await db.workflow.findUniqueOrThrow({ where: { id } });
    const mine = await saveCanvas(id, nodes, edges);
    const theirs = await saveCanvas(id, nodes, edges); // somebody else, between my save and my publish
    expect(await publishWorkflowApp(id, { name: 'Unseen' }, mine.revision)).toEqual({ ok: false, error: expect.stringContaining('changed somewhere else') });
    expect(await db.workflowApp.count({ where: { workflowId: id } })).toBe(0);
    expect((await publishWorkflowApp(id, { name: 'Unseen' }, theirs.revision)).ok).toBe(true);
    await deleteWorkflow(id);
  });

  it('refuses to publish an incomplete workflow', async () => {
    asAlice();
    const workflow = await db.workflow.findUniqueOrThrow({ where: { id: workflowId } });
    await saveCanvas(workflowId, workflow.nodes as any[], []);
    const outcome = await publishWorkflowApp(workflowId, { name: 'Support Triage' });
    expect(outcome).toEqual({ ok: false, errors: ['Connect a step to the Response node so the app has a result to show.'] });
    await saveCanvas(workflowId, workflow.nodes as any[], workflow.edges as any[]);
  });

  it('keeps apps inside their workspace', async () => {
    asBob();
    expect((await run(appId, { ticket: 'hi' })).status).toBe(404);
    expect((await fetchRun(firstRunId)).status).toBe(404);
    const { workspace } = await getActiveWorkspace();
    expect(await listSidebarApps(workspace.id)).toEqual([]);
    expect((await publishWorkflowApp(workflowId, { name: 'Stolen' })).ok).toBe(false);
  });

  it('lets viewers see results but not start runs', async () => {
    asMember();
    const orgWorkflowId = ok(await createWorkflowFromTemplate('resume-screener')).workflowId;
    const outcome = await publishWorkflowApp(orgWorkflowId, { name: 'Resume Screener', layout: 'list_detail' });
    expect(outcome).toEqual({ ok: true, slug: 'resume-screener', version: 1 });
    const { workspace } = await getActiveWorkspace();
    const [orgApp] = await listSidebarApps(workspace.id);

    const started = await run(orgApp.id, { job_description: 'Backend engineer', candidate: 'Ada', resume: 'Go and Postgres', must_haves: 'Go\nSQL' });
    const runId = (await started.json()).runId;
    const finished = await waitForRun(runId);
    expect(finished.status).toBe('success');
    expect(finished.inputs.must_haves).toEqual(['Go', 'SQL']);

    asViewer();
    expect((await run(orgApp.id, { job_description: 'x', candidate: 'y', resume: 'z' })).status).toBe(403);
    expect((await fetchRun(runId)).status).toBe(200);
    expect((await publishWorkflowApp(orgWorkflowId, { name: 'Changed' })).ok).toBe(false);
  });

  it('unpublishes and removes the app with its workflow', async () => {
    asAlice();
    expect((await unpublishWorkflowApp(workflowId)).ok).toBe(true);
    const { workspace } = await getActiveWorkspace();
    expect(await listSidebarApps(workspace.id)).toEqual([]);
    expect((await run(appId, { ticket: 'hi' })).status).toBe(404);
    const state = ok(await loadPublishState(workflowId));
    expect(state.app).toEqual(expect.objectContaining({ isActive: false, version: 2 }));

    // Republishing brings it back under the same slug.
    expect(await publishWorkflowApp(workflowId, { name: 'Support Triage' })).toEqual({ ok: true, slug: 'support-triage', version: 3 });

    await deleteWorkflow(workflowId);
    expect(await db.workflowApp.count({ where: { id: appId } })).toBe(0);
    expect(await db.workflowAppVersion.count({ where: { appId } })).toBe(0);
  });

  it('still runs workflows from the canvas', async () => {
    asAlice();
    const id = ok(await createWorkflowFromTemplate('resume-screener')).workflowId;
    const workflow = await db.workflow.findUniqueOrThrow({ where: { id } });
    const nodes = (workflow.nodes as any[]).map((node) =>
      node.type === 'requestInputs'
        ? { ...node, data: { fields: node.data.fields.map((field: any) => ({ ...field, value: `test ${field.name}` })) } }
        : node
    );
    const response = await executeCanvas(
      new Request('http://localhost/api/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflowId: id, nodes, edges: workflow.edges, scope: 'full' }),
      })
    );
    const { runId } = await response.json();
    let status = 'running';
    for (let i = 0; i < 200 && status === 'running'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      status = (await (await canvasStatus(new Request(`http://localhost/api/execute?runId=${runId}`))).json()).run.status;
    }
    expect(status).toBe('success');
    const stored = await db.workflowRun.findUniqueOrThrow({ where: { id: runId } });
    expect(stored.appVersionId).toBeNull();
    expect(String((stored.outputs as any).brief)).toContain('Resume of test candidate:');
  });

  const PDF = 'data:application/pdf;base64,JVBERi0xLjQKJcfsj6IK';
  let docAppId: string;
  let docWorkflowId: string;

  it('DocFlow: extracts a PDF, waits for review and saves the checked record', async () => {
    asAlice();
    docWorkflowId = ok(await createWorkflowFromTemplate('docflow')).workflowId;
    expect(await publishWorkflowApp(docWorkflowId, { name: 'DocFlow', icon: 'file-text' })).toEqual({ ok: true, slug: 'docflow', version: 1 });
    const { workspace } = await getActiveWorkspace();
    docAppId = (await listSidebarApps(workspace.id)).find((app) => app.slug === 'docflow')!.id;

    const started = await run(docAppId, { document: PDF, notes: 'Vendor is Acme' });
    const paused = await waitForRun((await started.json()).runId);
    expect(paused.status).toBe('waiting');
    expect(paused.inputs.document).toBe('[file]');
    const review = paused.reviews[0];
    expect(review.instructions).toContain('Vendor is Acme');
    expect(Object.keys(review.value).sort()).toEqual(['currency', 'date', 'document_number', 'total', 'vendor']);
    // In the order of the design, through the review, the result and the record (BUG-8).
    const designed = ['vendor', 'document_number', 'date', 'currency', 'total'];
    expect(Object.keys(review.value)).toEqual(designed);
    expect(Object.keys(paused.inputs)).toEqual(['document', 'notes']);

    await decideReview(review.id, { approved: true, value: { ...review.value, vendor: 'Acme Ltd' } });
    const finished = await waitForRun(paused.id);
    expect(finished.status).toBe('success');
    expect(finished.result.vendor).toBe('Acme Ltd');
    expect(Object.keys(finished.result)).toEqual(designed);

    const records = ok(await loadAppRecords(docAppId));
    expect(records).toEqual([expect.objectContaining({ collection: 'documents', data: expect.objectContaining({ vendor: 'Acme Ltd' }) })]);
    expect(Object.keys(records[0].data as object)).toEqual(designed);
  });

  it('runs test cases after publish without side effects', async () => {
    asAlice();
    const added = await addTestCase(docAppId, {
      name: 'Reads a PDF',
      inputs: { document: PDF },
      expectations: [
        { path: 'vendor', operator: 'not_empty', value: '' },
        { path: 'total', operator: 'gte', value: '0' },
      ],
    });
    expect(added.ok).toBe(true);
    expect((await addTestCase(docAppId, { name: 'Bad', inputs: {}, expectations: [] })).ok).toBe(false);

    expect(await publishWorkflowApp(docWorkflowId, { name: 'DocFlow', icon: 'file-text' })).toEqual({ ok: true, slug: 'docflow', version: 2 });
    let cases = ok(await loadTestCases(docAppId));
    for (let i = 0; i < 100 && cases[0].lastStatus === 'running'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      cases = ok(await loadTestCases(docAppId));
    }
    expect(cases[0]).toEqual(expect.objectContaining({ name: 'Reads a PDF', lastStatus: 'passed' }));
    // The test run approved its review automatically but saved no record.
    expect(ok(await loadAppRecords(docAppId))).toHaveLength(1);
    const history = await (await listRuns(new Request('http://localhost'), params({ appId: docAppId }))).json();
    expect(history.runs.every((item: { source: string }) => item.source !== 'test')).toBe(true);
  });

  it('retries a failed run from the failed step without repeating earlier steps', async () => {
    asAlice();
    const id = ok(await createWorkflowFromTemplate('resume-screener')).workflowId;
    await saveCanvas(
      id,
      [
        { id: 'in', type: 'requestInputs', position: { x: 0, y: 0 }, data: { fields: [{ id: 'q', name: 'q', type: 'text_field', value: '' }] } },
        { id: 'save', type: 'saveRecordNode', position: { x: 1, y: 0 }, data: { collection: 'calls' } },
        { id: 'call', type: 'httpNode', position: { x: 2, y: 0 }, data: { method: 'GET', url: 'http://127.0.0.1:9/{{inputs.q}}' } },
        { id: 'out', type: 'responseNode', position: { x: 3, y: 0 }, data: {} },
      ] as any,
      [
        { id: 'a', source: 'in', sourceHandle: 'q', target: 'save', targetHandle: 'Input' },
        { id: 'b', source: 'save', sourceHandle: 'Record', target: 'call', targetHandle: 'Input' },
        { id: 'c', source: 'call', sourceHandle: 'Response', target: 'out', targetHandle: 'result' },
      ] as any
    );
    expect(await publishWorkflowApp(id, { name: 'Fetcher' })).toEqual({ ok: true, slug: 'fetcher', version: 1 });
    const { workspace } = await getActiveWorkspace();
    const fetcherId = (await listSidebarApps(workspace.id)).find((app) => app.slug === 'fetcher')!.id;

    const failed = await waitForRun((await (await run(fetcherId, { q: 'ping' })).json()).runId);
    expect(failed.status).toBe('failed');
    expect(failed.error).toMatch(/private network|local/);
    expect(ok(await loadAppRecords(fetcherId))).toHaveLength(1);

    const retried = await retry(new Request('http://localhost', { method: 'POST' }), params({ runId: failed.id }));
    expect(retried.status).toBe(200);
    const again = await waitForRun(failed.id);
    expect(again.status).toBe('failed');
    expect(ok(await loadAppRecords(fetcherId))).toHaveLength(1);
    expect(await db.auditLog.count({ where: { action: 'workflow_run.retried', targetId: failed.id } })).toBe(1);
  });

  it('keeps a failed resume retryable when the worker cannot be reached', async () => {
    asAlice();
    const failedRun = await db.workflowRun.findFirstOrThrow({ where: { status: 'failed', appVersion: { app: { slug: 'fetcher' } } } });
    const { tasks } = jest.requireMock('@trigger.dev/sdk/v3') as { tasks: { trigger: jest.Mock } };
    process.env.TRIGGER_PROJECT_REF = 'proj_test';
    tasks.trigger.mockImplementationOnce(async () => {
      throw new Error('Trigger.dev is down');
    });
    try {
      const response = await retry(new Request('http://localhost', { method: 'POST' }), params({ runId: failedRun.id }));
      expect(response.status).toBe(500);
    } finally {
      delete process.env.TRIGGER_PROJECT_REF;
    }
    expect((await db.workflowRun.findUniqueOrThrow({ where: { id: failedRun.id } })).status).toBe('failed');
  });

  it('ignores a worker whose run was failed or retried in the meantime', async () => {
    asAlice();
    const { workspace } = await getActiveWorkspace();
    const workflow = await db.workflow.findFirstOrThrow({ where: { workspaceId: workspace.id } });
    const base = { workspaceId: workspace.id, workflowId: workflow.id };
    const stale = await db.workflowRun.create({ data: { ...base, userId: 'user_alice', scope: 'full', status: 'failed', definition: { nodes: [], edges: [] } } });
    const statusOf = async () => (await db.workflowRun.findUniqueOrThrow({ where: { id: stale.id } })).status;

    // Failed by the sweep while queued: the late worker leaves it alone.
    expect((await executeRun({ ...base, runId: stale.id, attempt: 0 })).status).toBe('skipped');
    expect(await statusOf()).toBe('failed');

    // Retried since: only the worker started for the new attempt runs it.
    await db.workflowRun.update({ where: { id: stale.id }, data: { status: 'running', attempt: 1 } });
    expect((await executeRun({ ...base, runId: stale.id, attempt: 0 })).status).toBe('skipped');
    expect(await statusOf()).toBe('running');
    expect((await executeRun({ ...base, runId: stale.id, attempt: 1 })).status).toBe('success');
    expect(await statusOf()).toBe('success');
    await db.workflowRun.delete({ where: { id: stale.id } });
  });

  it('keeps one record per Save Record step', async () => {
    asAlice();
    const id = ok(await createWorkflowFromTemplate('resume-screener')).workflowId;
    await saveCanvas(
      id,
      [
        { id: 'in', type: 'requestInputs', position: { x: 0, y: 0 }, data: { fields: [{ id: 'a', name: 'a', type: 'text_field', value: '' }, { id: 'b', name: 'b', type: 'text_field', value: '' }] } },
        { id: 'save-a', type: 'saveRecordNode', position: { x: 1, y: 0 }, data: {} },
        { id: 'save-b', type: 'saveRecordNode', position: { x: 1, y: 1 }, data: {} },
        { id: 'out', type: 'responseNode', position: { x: 2, y: 0 }, data: {} },
      ] as any,
      [
        { id: 'e1', source: 'in', sourceHandle: 'a', target: 'save-a', targetHandle: 'Input' },
        { id: 'e2', source: 'in', sourceHandle: 'b', target: 'save-b', targetHandle: 'Input' },
        { id: 'e3', source: 'save-b', sourceHandle: 'Record', target: 'out', targetHandle: 'result' },
      ] as any
    );
    expect((await publishWorkflowApp(id, { name: 'Two saves' })).ok).toBe(true);
    const { workspace } = await getActiveWorkspace();
    const appIdTwo = (await listSidebarApps(workspace.id)).find((app) => app.slug === 'two-saves')!.id;
    const finished = await waitForRun((await (await run(appIdTwo, { a: 'first', b: 'second' })).json()).runId);
    expect(finished.status).toBe('success');
    const records = ok(await loadAppRecords(appIdTwo));
    expect(records.map((record: any) => record.data.value).sort()).toEqual(['first', 'second']);
  });

  let screenerId: string;
  let apiKey: string;

  it('runs an app from a webhook / API call with a workspace API key', async () => {
    asAlice();
    const id = ok(await createWorkflowFromTemplate('resume-screener')).workflowId;
    expect((await publishWorkflowApp(id, { name: 'Resume Screener', description: 'Score a resume' })).ok).toBe(true);
    const { workspace } = await getActiveWorkspace();
    screenerId = (await listSidebarApps(workspace.id)).find((app) => app.slug === 'resume-screener')!.id;
    apiKey = ok(await addApiKey('Zapier')).key;

    const call = (key: string | null, body: unknown) =>
      publicRun(
        new Request('http://localhost/api/public/apps/resume-screener/runs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
          body: JSON.stringify(body),
        }),
        params({ appSlug: 'resume-screener' })
      );
    const inputs = { job_description: 'Backend engineer', candidate: 'Ada', resume: 'Go, Postgres' };

    expect((await call(null, inputs)).status).toBe(401);
    expect((await call('nfk_wrong', inputs)).status).toBe(401);
    expect((await call(apiKey, inputs)).status).toBe(404); // API access is off by default

    const listApps = async (key: string | null) =>
      publicApps(new Request('http://localhost/api/public/apps', { headers: key ? { Authorization: `Bearer ${key}` } : {} }));
    expect((await listApps(null)).status).toBe(401);
    expect((await (await listApps(apiKey)).json()).apps).toEqual([]); // only apps with API access are listed

    expect(await saveTriggerSettings(screenerId, { apiEnabled: true, mcpEnabled: true, scheduleInterval: null })).toEqual({ ok: true });
    const listed = (await (await listApps(apiKey)).json()).apps;
    expect(listed).toEqual([
      expect.objectContaining({
        slug: 'resume-screener',
        name: 'Resume Screener',
        description: 'Score a resume',
        fields: expect.arrayContaining([expect.objectContaining({ name: 'candidate', required: true })]),
      }),
    ]);
    expect((await call(apiKey, { candidate: 'Ada' })).status).toBe(422);
    process.env.APP_URL = 'https://app.example.com';
    const accepted = await call(apiKey, inputs); // the form values as the whole body, like a webhook
    delete process.env.APP_URL;
    expect(accepted.status).toBe(202);
    const { runId, statusUrl } = await accepted.json();
    // Characters the database can't store are left out, and never a server error (BUG-9).
    const odd = await call(apiKey, { ...inputs, candidate: 'A\u0000da', resume: 'half \ud83d' }); // BUG-23
    expect(odd.status).toBe(202);
    const oddRun = await waitForRun((await odd.json()).runId);
    expect([oddRun.status, oddRun.inputs.candidate]).toEqual(['success', 'Ada']);
    expect(oddRun.inputs.resume).toBe('half');
    const nowhere = await publicRun(new Request('http://localhost', { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: '{}' }), params({ appSlug: 'a\u0000' }));
    expect([nowhere.status, (await nowhere.json()).error]).toEqual([422, expect.stringContaining("can't be stored")]);
    // The server listens on http://localhost here; people reach it at APP_URL.
    expect(statusUrl).toBe(`https://app.example.com/api/public/apps/runs/${runId}`);

    let status: any = {};
    for (let i = 0; i < 100 && status.status !== 'success'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      status = await (await publicStatus(new Request(statusUrl, { headers: { Authorization: `Bearer ${apiKey}` } }), params({ runId }))).json();
    }
    expect(status).toEqual(expect.objectContaining({ status: 'success', result: expect.objectContaining({ score: expect.any(Number) }) }));

    asBob();
    const bobKey = ok(await addApiKey('Bob')).key;
    expect((await (await listApps(bobKey)).json()).apps).toEqual([]); // another workspace's key sees none of them
    expect((await publicStatus(new Request(statusUrl, { headers: { Authorization: `Bearer ${bobKey}` } }), params({ runId }))).status).toBe(404);
  });

  it('serves apps as MCP tools', async () => {
    const rpc = async (body: unknown, key = apiKey) =>
      mcp(new Request('http://localhost/api/public/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body) }));

    const init = await (await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })).json();
    expect(init.result).toEqual(expect.objectContaining({ protocolVersion: '2025-06-18', serverInfo: expect.objectContaining({ name: 'nextflow-apps' }) }));
    expect((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);

    const list = await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
    expect(list.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['run_resume_screener', 'get_app_run']);
    expect(list.result.tools[0].inputSchema.required).toEqual(['job_description', 'candidate', 'resume']);

    const called = await (await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'run_resume_screener', arguments: { job_description: 'SRE', candidate: 'Lin', resume: 'Kubernetes' } } })).json();
    const payload = JSON.parse(called.result.content[0].text);
    expect(payload).toEqual(expect.objectContaining({ status: 'success', result: expect.objectContaining({ recommendation: expect.any(String) }) }));
    expect(await db.workflowRun.count({ where: { id: payload.run_id, source: 'mcp' } })).toBe(1);

    const runResult = async (runId: string) => (await (await rpc({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_app_run', arguments: { run_id: runId } } })).json()).result;
    expect(JSON.parse((await runResult(payload.run_id)).content[0].text)).toEqual(expect.objectContaining({ run_id: payload.run_id, status: 'success' }));
    // Runs of an app that is not exposed to AI stay private.
    await db.workflowApp.update({ where: { id: screenerId }, data: { mcpEnabled: false } });
    try {
      expect(await runResult(payload.run_id)).toEqual(expect.objectContaining({ isError: true, content: [expect.objectContaining({ text: 'Run not found.' })] }));
    } finally {
      await db.workflowApp.update({ where: { id: screenerId }, data: { mcpEnabled: true } });
    }

    const bad = await (await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'run_resume_screener', arguments: {} } })).json();
    expect(bad.result.isError).toBe(true);
    expect((await (await rpc({ jsonrpc: '2.0', id: 5, method: 'nope' })).json()).error.code).toBe(-32601);
    expect((await rpc({ jsonrpc: '2.0', id: 6, method: 'tools/list' }, 'nfk_bad')).status).toBe(401);

    // Every message in a batch counts against the 120-per-minute limit.
    const batch = Array.from({ length: 20 }, (_, i) => ({ jsonrpc: '2.0', id: 100 + i, method: 'ping' }));
    const statuses: number[] = [];
    for (let i = 0; i < 7; i += 1) statuses.push((await rpc(batch)).status);
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses.slice(5)).toEqual([429, 429]);
  });

  it('starts scheduled runs exactly once per due time', async () => {
    asAlice();
    jest.mocked(revalidatePath).mockClear();
    const invalid = await saveTriggerSettings(screenerId, { apiEnabled: true, mcpEnabled: true, scheduleInterval: 'daily', scheduleInputs: {} });
    expect(invalid).toEqual({ ok: false, fieldErrors: expect.objectContaining({ resume: 'This field is required.' }) });
    expect(revalidatePath).not.toHaveBeenCalled(); // a refresh would take away what was typed (BUG-10)

    const saved = await saveTriggerSettings(screenerId, {
      apiEnabled: true,
      mcpEnabled: true,
      scheduleInterval: 'daily',
      scheduleInputs: { job_description: 'Daily role', candidate: 'Sam', resume: 'Python' },
    });
    expect(saved).toEqual({ ok: true });
    const app = await db.workflowApp.findUniqueOrThrow({ where: { id: screenerId } });
    expect(app.nextScheduledAt!.getTime()).toBeGreaterThan(Date.now() + 23 * 3600 * 1000);

    await db.workflowApp.update({ where: { id: screenerId }, data: { nextScheduledAt: new Date(Date.now() - 1000) } });
    const tick = await (await cronApps(new Request('http://localhost/api/cron/apps'))).json();
    expect(tick).toEqual({ due: 1, started: 1, skipped: 0 });
    expect(await (await cronApps(new Request('http://localhost/api/cron/apps'))).json()).toEqual({ due: 0, started: 0, skipped: 0 });

    const scheduled = await db.workflowRun.findFirstOrThrow({ where: { source: 'schedule' } });
    expect(scheduled.inputs).toEqual({ job_description: 'Daily role', candidate: 'Sam', resume: 'Python', must_haves: [] });
    expect((await waitForRun(scheduled.id)).status).toBe('success');

    // A closed workspace (waiting for its purge) starts no scheduled runs.
    const { workspace } = await getActiveWorkspace();
    await db.workflowApp.update({ where: { id: screenerId }, data: { nextScheduledAt: new Date(Date.now() - 1000) } });
    await db.workspace.update({ where: { id: workspace.id }, data: { deletedAt: new Date() } });
    try {
      expect(await (await cronApps(new Request('http://localhost/api/cron/apps'))).json()).toEqual({ due: 0, started: 0, skipped: 0 });
    } finally {
      await db.workspace.update({ where: { id: workspace.id }, data: { deletedAt: null } });
      await db.workflowApp.update({ where: { id: screenerId }, data: { scheduleInterval: null, nextScheduledAt: null } });
    }
  });

  it('counts AI steps against the AI quota', async () => {
    asAlice();
    const { workspace } = await getActiveWorkspace();
    const inputs = { job_description: 'Data engineer', candidate: 'Kim', resume: 'Spark' };
    const aiCalls = async () => (await db.usage.findFirst({ where: { workspaceId: workspace.id } }))?.aiCalls ?? 0;

    const before = await aiCalls();
    const done = await waitForRun((await (await run(screenerId, inputs)).json()).runId);
    expect(done.status).toBe('success');
    expect(await aiCalls()).toBeGreaterThan(before);

    // At the plan limit the AI step fails with the quota message instead of calling the model.
    await db.usage.updateMany({ where: { workspaceId: workspace.id }, data: { aiCalls: 200 } });
    try {
      const blocked = await waitForRun((await (await run(screenerId, inputs)).json()).runId);
      expect(blocked.status).toBe('failed');
      expect(blocked.error).toMatch(/plan includes 200 AI actions/);
      expect(await aiCalls()).toBe(200);
    } finally {
      await db.usage.updateMany({ where: { workspaceId: workspace.id }, data: { aiCalls: 0 } });
    }
  });

  it('canvas AI assistant builds and changes a workflow', async () => {
    asAlice();
    const id = await createWorkflow('Untitled Workflow');
    const fresh = await db.workflow.findUniqueOrThrow({ where: { id } });
    const { workspace } = await getActiveWorkspace();
    const usageBefore = (await db.usage.findFirst({ where: { workspaceId: workspace.id } }))?.aiCalls ?? 0;

    const created = ok(await assistWorkflow(id, { request: 'Read a contract PDF and extract the key terms', mode: 'create', nodes: fresh.nodes as any, edges: [] }));
    expect(created.nodes.map((node) => node.type)).toEqual(['requestInputs', 'extractNode', 'responseNode']);
    expect(created.nodes[0].id).toBe('request-inputs');
    expect(created.warnings).toEqual([]);
    expect((await db.usage.findFirstOrThrow({ where: { workspaceId: workspace.id } })).aiCalls).toBe(usageBefore + 1);

    const changed = ok(await assistWorkflow(id, { request: 'add a human review step', mode: 'modify', nodes: created.nodes as any, edges: created.edges as any, history: ['Read a contract PDF'] }));
    expect(changed.nodes.map((node) => node.type)).toContain('humanReviewNode');

    // The assistant never saves; the canvas autosave does.
    expect((await db.workflow.findUniqueOrThrow({ where: { id } })).nodes).toEqual(fresh.nodes);

    // Saved and published, the generated workflow works as an app.
    await saveCanvas(id, changed.nodes as any, changed.edges as any);
    expect((await publishWorkflowApp(id, { name: 'Contract terms' })).ok).toBe(true);

    expect(await assistWorkflow(id, { request: 'x', mode: 'create', nodes: [], edges: [] })).toEqual({ ok: false, error: 'Some fields are invalid.' });
    asBob();
    expect(await assistWorkflow(id, { request: 'Build something', mode: 'create', nodes: [], edges: [] })).toEqual({ ok: false, error: 'Workflow not found.' });
    asViewer();
    expect((await assistWorkflow(id, { request: 'Build something', mode: 'create', nodes: [], edges: [] })).ok).toBe(false);
  });
});
