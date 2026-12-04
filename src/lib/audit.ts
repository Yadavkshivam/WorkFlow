import 'server-only';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';

type AuditClient = Pick<Prisma.TransactionClient, 'auditLog'>;

export type AuditEntry = {
  workspaceId: string;
  actorId: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  // Keep this small: ids and changed field names, never document text, emails or secrets.
  meta?: Prisma.InputJsonValue;
};

// Append-only: there is intentionally no update or delete helper.
export async function recordAudit(entry: AuditEntry, client: AuditClient = db) {
  await client.auditLog.create({
    data: {
      workspaceId: entry.workspaceId,
      actorId: entry.actorId,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId ?? null,
      meta: entry.meta,
    },
  });
}
