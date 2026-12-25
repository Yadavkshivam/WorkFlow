import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { rateLimit } from '@/lib/rate-limit';
import { exportWorkspaceData } from '@/modules/workspace/lifecycle';

export const runtime = 'nodejs';
export const maxDuration = 60;

// GET /api/workspace/export: all of the workspace's data as one JSON file.
// Owners only; limited to a few exports an hour.
export async function GET() {
  try {
    const ctx = await requireWorkspace('OWNER');
    const limit = await rateLimit('workspace-export', ctx.workspace.id, 5, 3600);
    if (!limit.allowed) return NextResponse.json({ error: 'Too many exports. Try again later.' }, { status: 429 });
    const data = await exportWorkspaceData(ctx);
    const fileName = `${ctx.workspace.slug}-export-${new Date().toISOString().slice(0, 10)}.json`;
    return new NextResponse(JSON.stringify(data, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return errorResponse(error, 'Workspace export error:');
  }
}
