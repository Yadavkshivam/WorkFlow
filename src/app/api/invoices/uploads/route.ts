import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { createUploadSlots, uploadRequestSchema } from '@/modules/invoices/service';

export const runtime = 'nodejs';

// Step 1 of an upload: reserves a document per file and returns where to PUT it.
export async function POST(req: Request) {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const input = uploadRequestSchema.parse(await req.json());
    return NextResponse.json({ slots: await createUploadSlots(ctx, input) });
  } catch (error) {
    return errorResponse(error, 'Invoice upload slot error:');
  }
}
