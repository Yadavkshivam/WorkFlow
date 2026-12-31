import { randomUUID } from 'node:crypto';
import { db } from '@/lib/db';
import { PUT } from '@/app/api/workflows/[workflowId]/graph/route';

/** Saves a workflow the way the canvas does, as the signed-in test user. `replaces` defaults to the saved revision, as when the page was just opened. */
export async function saveCanvas(workflowId: string, nodes: unknown, edges: unknown, replaces?: string[] | null) {
  if (replaces === undefined) {
    const now = await db.workflow.findUnique({ where: { id: workflowId }, select: { revision: true } });
    replaces = now ? [now.revision] : null;
  }
  const revision = randomUUID();
  const body = JSON.stringify({ nodes, edges, revision, ...(replaces ? { replaces } : {}) });
  const response = await PUT(new Request('http://localhost', { method: 'PUT', body }), { params: Promise.resolve({ workflowId }) });
  return { status: response.status, revision, body: await response.json() };
}
