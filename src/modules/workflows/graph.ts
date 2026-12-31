import 'server-only';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '@/lib/db';
import { ConflictError, NotFoundError } from '@/lib/errors';
import { asJson } from '@/lib/json';
import { workflowEdgeSchema, workflowNodeSchema } from '@/lib/workflow-schema';

export const CHANGED_ELSEWHERE = 'This workflow was changed somewhere else in the meantime. Reload the page and try again.';

/** For every write of nodes or edges: marks that the workflow is another one now. */
export const nextRevision = () => ({ revision: randomUUID() });

export const saveGraphSchema = z.object({
  nodes: z.array(workflowNodeSchema.loose()),
  edges: z.array(workflowEdgeSchema.loose()),
  // The revision this save becomes. The browser chooses it, so it knows its own
  // work again also when the answer got lost.
  revision: z.uuid(),
  // The revisions it may replace: the one the canvas started from, and those of
  // its own saves that were never answered. Left out: replace whatever is there.
  replaces: z.array(z.string().max(60)).min(1).max(60).optional(),
});

/** Saves the canvas, unless the workflow was changed by something else since. */
export async function saveGraph(workspaceId: string, workflowId: string, input: z.output<typeof saveGraphSchema>) {
  const where = { id: workflowId, workspaceId };
  const { count } = await db.workflow.updateMany({
    where: { ...where, ...(input.replaces ? { revision: { in: input.replaces } } : {}) },
    data: { nodes: asJson(input.nodes), edges: asJson(input.edges), revision: input.revision, undo: Prisma.DbNull },
  });
  if (count > 0) return;
  if ((await db.workflow.count({ where })) === 0) throw new NotFoundError('Workflow not found.');
  throw new ConflictError(CHANGED_ELSEWHERE);
}
