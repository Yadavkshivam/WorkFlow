import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { exportAuditLog, parseRange } from '@/modules/audit/export';

export const runtime = 'nodejs';

// GET /api/audit-log/export?from=2026-01-01&to=2026-03-31 (both optional, UTC days)
// Admins and owners only: the log shows who did what across the workspace.
export async function GET(req: Request) {
  try {
    const ctx = await requireWorkspace('ADMIN');
    const url = new URL(req.url);
    const range = parseRange(url.searchParams.get('from'), url.searchParams.get('to'));
    const { csv, fileName } = await exportAuditLog(ctx, range);
    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return errorResponse(error, 'Audit log export error:');
  }
}
