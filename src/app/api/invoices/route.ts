import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { registerRequestSchema, registerUploadedDocuments } from '@/modules/invoices/service';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Step 2 of an upload: verifies the stored files and queues extraction.
// 202 because extraction finishes asynchronously; poll the invoice list.
export async function POST(req: Request) {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const { documentIds } = registerRequestSchema.parse(await req.json());
    const results = await registerUploadedDocuments(ctx, documentIds);
    return NextResponse.json({ results }, { status: 202 });
  } catch (error) {
    return errorResponse(error, 'Invoice registration error:');
  }
}
