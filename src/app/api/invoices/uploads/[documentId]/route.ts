import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { storeLocalUpload } from '@/modules/invoices/service';

export const runtime = 'nodejs';

// Receives file bytes when the local development storage driver is active.
// With R2, browsers PUT straight to a presigned URL and this returns 404.
export async function PUT(req: Request, { params }: { params: Promise<{ documentId: string }> }) {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const { documentId } = await params;
    const bytes = new Uint8Array(await req.arrayBuffer());
    await storeLocalUpload(ctx, documentId, bytes);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return errorResponse(error, 'Local upload error:');
  }
}
