import 'server-only';
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { asJson } from '@/lib/json';

const MAX_RECORD_BYTES = 200_000;

// Drops file contents (data URLs) so records stay small and safe to list.
function compact(value: unknown): unknown {
  if (typeof value === 'string') return /^data:[\w/.+-]+;base64,/.test(value) ? '[file]' : value;
  if (Array.isArray(value)) return value.map(compact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key]) => !key.startsWith('__')).map(([key, item]) => [key, compact(item)]));
  }
  return value;
}

export async function saveAppRecord(input: {
  workspaceId: string;
  workflowId: string;
  runId: string | null;
  nodeId: string | null;
  collection: string;
  data: Record<string, unknown>;
}) {
  const data = asJson(compact(input.data));
  if (JSON.stringify(data).length > MAX_RECORD_BYTES) throw new Error('Save record: the value is larger than 200 KB.');
  // A resumed or retried run must not save the same step's record twice.
  const existingFor = () =>
    input.runId && input.nodeId
      ? db.appRecord.findFirst({ where: { workspaceId: input.workspaceId, runId: input.runId, nodeId: input.nodeId }, select: { id: true } })
      : null;
  const existing = await existingFor();
  if (existing) return existing.id;
  try {
    const record = await db.appRecord.create({
      data: {
        workspaceId: input.workspaceId,
        workflowId: input.workflowId,
        runId: input.runId,
        nodeId: input.nodeId,
        collection: input.collection || 'records',
        data,
      },
      select: { id: true },
    });
    return record.id;
  } catch (error) {
    // Two attempts raced; the other one saved it.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const saved = await existingFor();
      if (saved) return saved.id;
    }
    throw error;
  }
}

export async function listAppRecords(workspaceId: string, workflowId: string, take = 200) {
  const records = await db.appRecord.findMany({
    where: { workspaceId, workflowId },
    orderBy: { createdAt: 'desc' },
    take,
    select: { id: true, collection: true, data: true, createdAt: true, runId: true },
  });
  return records.map((record) => ({ ...record, createdAt: record.createdAt.toISOString() }));
}

export async function deleteAppRecord(workspaceId: string, workflowId: string, recordId: string) {
  const { count } = await db.appRecord.deleteMany({ where: { id: recordId, workspaceId, workflowId } });
  return count > 0;
}
