import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { readBodyLimited } from '@/lib/request-body';
import { saveGraph, saveGraphSchema } from '@/modules/workflows/graph';
import { parseJson } from '@/lib/json';
import { MAX_REQUEST_BYTES, TOO_BIG } from '@/lib/limits';

export const runtime = 'nodejs';

// Saves the canvas. A route and not a server action: only a plain request can
// still be sent while the page closes, and it answers with a clear status
// (401 signed out, 409 changed somewhere else).
export async function PUT(req: Request, { params }: { params: Promise<{ workflowId: string }> }) {
  try {
    const { workspace } = await requireWorkspace('OPERATOR');
    const { workflowId } = await params;
    const text = await readBodyLimited(req, MAX_REQUEST_BYTES);
    if (text === null) return NextResponse.json({ error: TOO_BIG }, { status: 413 });
    let body: unknown = null;
    try {
      body = parseJson(text);
    } catch {
      return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
    }
    const graph = saveGraphSchema.parse(body);
    await saveGraph(workspace.id, workflowId, graph);
    return NextResponse.json({ revision: graph.revision });
  } catch (error) {
    return errorResponse(error, 'Saving a workflow failed');
  }
}
