import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { readBodyLimited } from '@/lib/request-body';
import { saveGraph, saveGraphSchema } from '@/modules/workflows/graph';
import { parseJson } from '@/lib/json';

export const runtime = 'nodejs';

const MAX_BYTES = 50_000_000; // test values can hold pictures and files

// Saves the canvas. A route and not a server action: only a plain request can
// still be sent while the page closes, and it answers with a clear status
// (401 signed out, 409 changed somewhere else).
export async function PUT(req: Request, { params }: { params: Promise<{ workflowId: string }> }) {
  try {
    const { workspace } = await requireWorkspace('OPERATOR');
    const { workflowId } = await params;
    const text = await readBodyLimited(req, MAX_BYTES);
    if (text === null) return NextResponse.json({ error: 'This workflow is too large to save. Remove large test files.' }, { status: 413 });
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
