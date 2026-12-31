/**
 * @jest-environment node
 *
 * Tenant isolation against a real Postgres. Runs only when TEST_DATABASE_URL
 * points at localhost, because it truncates every table first:
 *
 *   TEST_DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx jest workspace-isolation
 */
import type { Prisma } from '@prisma/client';

type MockSession = { userId: string | null; orgId: string | null; orgRole: string | null; orgSlug: string | null };
let mockSession: MockSession = { userId: null, orgId: null, orgRole: null, orgSlug: null };

jest.mock('server-only', () => ({}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn(), unstable_noStore: jest.fn() }));
jest.mock('@trigger.dev/sdk/v3', () => ({ tasks: { trigger: jest.fn() } }));
jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn(async () => mockSession),
  clerkClient: jest.fn(async () => ({
    organizations: { getOrganization: async () => ({ name: 'Acme Ltd' }) },
  })),
}));

import { db } from '@/lib/db';
import { settleBackgroundJobs } from '@/test-utils/settle';
import { ForbiddenError, getActiveWorkspace } from '@/lib/auth/workspace';
import { createWorkflow, deleteWorkflow, renameWorkflow } from '@/actions/workflow';
import { saveCanvas } from '@/test-utils/save-canvas';
import { getWorkflowRuns } from '@/actions/workflowRun';
import { GET as getRun, POST as executeWorkflow } from '@/app/api/execute/route';

const TEST_URL = process.env.TEST_DATABASE_URL ?? '';
const isLocalTestDb = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(TEST_URL);
const describeDb = isLocalTestDb ? describe : describe.skip;

function actAs(userId: string, org?: { orgId: string; orgRole: string; orgSlug: string }) {
  mockSession = {
    userId,
    orgId: org?.orgId ?? null,
    orgRole: org?.orgRole ?? null,
    orgSlug: org?.orgSlug ?? null,
  };
}

function executeRequest(workflowId: string, nodes: unknown[] = [], edges: unknown[] = []) {
  return new Request('http://localhost/api/execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workflowId, nodes, edges, scope: 'full' }),
  });
}

async function waitForRun(runId: string) {
  for (let i = 0; i < 50; i += 1) {
    const run = await db.workflowRun.findUnique({ where: { id: runId } });
    if (run && run.status !== 'running') return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('run did not finish');
}

const ACME = { orgId: 'org_acme', orgSlug: 'acme' };

describeDb('workspace isolation', () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    delete process.env.TRIGGER_PROJECT_REF;
    await db.$executeRawUnsafe(
      'TRUNCATE "AuditLog", "Usage", "Member", "WorkflowRun", "Workflow", "Workspace" CASCADE'
    );
  });

  afterAll(async () => {
    await settleBackgroundJobs();
    await db.$disconnect();
  });

  it('gives each user their own personal workspace', async () => {
    actAs('user_alice');
    const alice = await getActiveWorkspace();
    actAs('user_bob');
    const bob = await getActiveWorkspace();

    expect(alice.workspace.id).not.toBe(bob.workspace.id);
    expect(alice.role).toBe('OWNER');
    expect(alice.workspace.slug).toMatch(/^personal-/);
  });

  it('does not let another workspace read, change, run or delete a workflow', async () => {
    actAs('user_alice');
    const aliceWorkflowId = await createWorkflow('Alice private flow');
    const aliceWorkspace = (await getActiveWorkspace()).workspace;

    // Alice runs it once so there is a run for Bob to try to read.
    const started = await executeWorkflow(executeRequest(aliceWorkflowId));
    expect(started.status).toBe(200);
    const { runId: aliceRunId } = await started.json();
    await waitForRun(aliceRunId);

    actAs('user_bob');
    const bobWorkspace = (await getActiveWorkspace()).workspace;

    const visibleToBob = await db.workflow.findMany({ where: { workspaceId: bobWorkspace.id } });
    expect(visibleToBob.map((wf) => wf.id)).not.toContain(aliceWorkflowId);

    await renameWorkflow(aliceWorkflowId, 'renamed by bob');
    expect((await saveCanvas(aliceWorkflowId, [], [])).status).toBe(404);
    expect((await saveCanvas(aliceWorkflowId, [], [], null)).status).toBe(404);
    await deleteWorkflow(aliceWorkflowId);

    const untouched = await db.workflow.findUniqueOrThrow({ where: { id: aliceWorkflowId } });
    expect(untouched.name).toBe('Alice private flow');
    expect(untouched.workspaceId).toBe(aliceWorkspace.id);
    expect((untouched.nodes as Prisma.JsonArray).length).toBe(2);

    const runsBefore = await db.workflowRun.count({ where: { workflowId: aliceWorkflowId } });
    const bobExecute = await executeWorkflow(executeRequest(aliceWorkflowId));
    expect(bobExecute.status).toBe(404);
    expect(await db.workflowRun.count({ where: { workflowId: aliceWorkflowId } })).toBe(runsBefore);

    const bobReadRun = await getRun(new Request(`http://localhost/api/execute?runId=${aliceRunId}`));
    expect(bobReadRun.status).toBe(404);

    expect(await getWorkflowRuns(aliceWorkflowId)).toEqual([]);

    const bobAudit = await db.auditLog.count({ where: { workspaceId: bobWorkspace.id } });
    expect(bobAudit).toBe(0);
  });

  it('stores run outputs on the run and leaves the workflow definition unchanged', async () => {
    actAs('user_carol');
    const workflowId = await createWorkflow('Definition stays put');
    const before = await db.workflow.findUniqueOrThrow({ where: { id: workflowId } });

    const nodes = [
      { id: 'request-inputs', type: 'requestInputs', position: { x: 0, y: 0 }, data: { fields: [{ id: 'f1', name: 'topic', type: 'text', value: 'hello' }] } },
      { id: 'response', type: 'responseNode', position: { x: 100, y: 0 }, data: {} },
    ];
    const edges = [{ id: 'e1', source: 'request-inputs', target: 'response', sourceHandle: 'topic', targetHandle: 'result' }];

    const res = await executeWorkflow(executeRequest(workflowId, nodes, edges));
    const { runId } = await res.json();
    const run = await waitForRun(runId);

    expect(run.status).toBe('success');
    expect(run.definition).toEqual(expect.objectContaining({ nodes: expect.any(Array), edges: expect.any(Array) }));
    expect((run.outputs as Record<string, unknown>).response).toBe('hello');

    const after = await db.workflow.findUniqueOrThrow({ where: { id: workflowId } });
    expect(after.nodes).toEqual(before.nodes);
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
  });

  it('shares an organization workspace between its members and keeps it apart from personal ones', async () => {
    actAs('user_dave', { ...ACME, orgRole: 'org:admin' });
    const daveOrg = await getActiveWorkspace();
    expect(daveOrg.workspace.slug).toBe('acme');
    expect(daveOrg.workspace.name).toBe('Acme Ltd');
    expect(daveOrg.role).toBe('ADMIN');
    // Three people join this team: give it a plan with enough seats.
    await db.workspace.update({ where: { id: daveOrg.workspace.id }, data: { plan: 'growth', planStatus: 'active' } });
    const sharedId = await createWorkflow('Team flow');

    actAs('user_erin', { ...ACME, orgRole: 'org:member' });
    const erinOrg = await getActiveWorkspace();
    expect(erinOrg.workspace.id).toBe(daveOrg.workspace.id);
    await renameWorkflow(sharedId, 'Team flow v2');
    expect((await db.workflow.findUniqueOrThrow({ where: { id: sharedId } })).name).toBe('Team flow v2');

    // Dave's personal workspace does not see the team workflow.
    actAs('user_dave');
    const davePersonal = await getActiveWorkspace();
    expect(davePersonal.workspace.id).not.toBe(daveOrg.workspace.id);
    await renameWorkflow(sharedId, 'renamed from personal');
    expect((await db.workflow.findUniqueOrThrow({ where: { id: sharedId } })).name).toBe('Team flow v2');
  });

  it('keeps viewers read-only on the server', async () => {
    actAs('user_dave', { ...ACME, orgRole: 'org:admin' });
    const teamWorkflow = await db.workflow.findFirstOrThrow({ where: { name: 'Team flow v2' } });

    actAs('user_frank', { ...ACME, orgRole: 'org:viewer' });
    await expect(createWorkflow('viewer flow')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(deleteWorkflow(teamWorkflow.id)).rejects.toBeInstanceOf(ForbiddenError);

    expect((await saveCanvas(teamWorkflow.id, [], [])).status).toBe(403);
    const res = await executeWorkflow(executeRequest(teamWorkflow.id));
    expect(res.status).toBe(403);

    // Viewers can still read runs in their workspace.
    await expect(getWorkflowRuns(teamWorkflow.id)).resolves.toEqual(expect.any(Array));
  });

  it('keeps the keys of HTTP steps from viewers, also in runs (BUG-18)', async () => {
    actAs('user_dave', { ...ACME, orgRole: 'org:admin' });
    const id = await createWorkflow('With a key');
    const nodes = [{ id: 'h', type: 'httpNode', position: { x: 0, y: 0 }, data: { method: 'GET', url: 'http://127.0.0.1:1/?token=SUPERSECRET', headers: 'Authorization: Bearer SUPERSECRET' } }];
    expect((await saveCanvas(id, nodes, [])).status).toBe(200);
    const { runId } = await (await executeWorkflow(executeRequest(id, nodes, []))).json();
    await waitForRun(runId);
    const read = async () => {
      const response = await getRun(new Request(`http://localhost/api/execute?runId=${runId}`));
      expect(response.status).toBe(200);
      return response.text();
    };
    expect(await read()).toContain('Bearer SUPERSECRET'); // who may change it needs it

    actAs('user_frank', { ...ACME, orgRole: 'org:viewer' });
    const seen = await read();
    expect(seen).not.toContain('SUPERSECRET');
    expect(JSON.parse(seen).workflow.nodes[0].data).toEqual(expect.objectContaining({ method: 'GET', headers: 'Authorization: ••••••', executionStatus: 'failed' }));
    expect(JSON.stringify(await getWorkflowRuns(id))).not.toContain('SUPERSECRET');
  });

  it('records an audit entry when a workflow is deleted', async () => {
    actAs('user_dave', { ...ACME, orgRole: 'org:admin' });
    const id = await createWorkflow('To delete');
    await deleteWorkflow(id);

    const entry = await db.auditLog.findFirst({ where: { targetId: id } });
    expect(entry).toEqual(expect.objectContaining({ action: 'workflow.deleted', actorId: 'user_dave', targetType: 'workflow' }));
  });

  it('rejects requests with no signed-in user', async () => {
    mockSession = { userId: null, orgId: null, orgRole: null, orgSlug: null };
    const res = await executeWorkflow(executeRequest('anything'));
    expect(res.status).toBe(401);
  });
});
