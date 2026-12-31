import 'server-only';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { InputError } from '@/lib/errors';
import { textCell } from '@/modules/invoices/export-csv';

// Enough for years of activity in one file; a larger range is refused so a
// single request can't hold the database for long.
export const MAX_AUDIT_EXPORT_ROWS = 50_000;

export type AuditRow = {
  id: string;
  createdAt: Date;
  actorId: string;
  action: string;
  targetType: string;
  targetId: string | null;
  meta: unknown;
};

const HEADER = ['id', 'created_at_utc', 'actor_id', 'action', 'target_type', 'target_id', 'details'];

export function buildAuditCsv(rows: AuditRow[]) {
  const lines = [HEADER.join(',')];
  for (const row of rows) {
    lines.push(
      [
        textCell(row.id),
        row.createdAt.toISOString(),
        textCell(row.actorId),
        textCell(row.action),
        textCell(row.targetType),
        textCell(row.targetId),
        textCell(row.meta === null || row.meta === undefined ? '' : JSON.stringify(row.meta)),
      ].join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function parseRange(fromParam: string | null, toParam: string | null, now = new Date()) {
  const parse = (value: string | null, name: string) => {
    if (!value) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new InputError(`${name} must be a date like 2026-01-31`);
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) throw new InputError(`${name} is not a valid date`);
    return date;
  };
  const from = parse(fromParam, 'from');
  const toDay = parse(toParam, 'to');
  // "to" is inclusive: everything before the start of the next day.
  const to = toDay ? new Date(toDay.getTime() + 24 * 60 * 60 * 1000) : now;
  if (from && from >= to) throw new InputError('from must be before to');
  return { from, to };
}

/** Admin-only CSV of the workspace audit log. The export itself is audited. */
export async function exportAuditLog(ctx: WorkspaceContext, range: { from: Date | null; to: Date }) {
  const where = {
    workspaceId: ctx.workspace.id,
    createdAt: { ...(range.from ? { gte: range.from } : {}), lt: range.to },
  };
  const count = await db.auditLog.count({ where });
  if (count > MAX_AUDIT_EXPORT_ROWS) {
    throw new InputError(`That range has ${count} entries; export at most ${MAX_AUDIT_EXPORT_ROWS} at a time by choosing a shorter range.`);
  }
  const rows = await db.auditLog.findMany({ where, orderBy: { createdAt: 'asc' } });

  await recordAudit({
    workspaceId: ctx.workspace.id,
    actorId: ctx.userId,
    action: 'audit_log.exported',
    targetType: 'audit_log',
    meta: { rows: rows.length, from: range.from?.toISOString() ?? null, to: range.to.toISOString() },
  });

  const stamp = new Date().toISOString().slice(0, 10);
  return { csv: buildAuditCsv(rows), fileName: `audit-log-${ctx.workspace.slug}-${stamp}.csv`, rows: rows.length };
}
