import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { getStorage } from '@/integrations/storage';

export const runtime = 'nodejs';

// Serves an invoice's source file to members of its workspace only: a
// short-lived signed redirect with R2, streamed bytes with local storage.
export async function GET(_req: Request, { params }: { params: Promise<{ invoiceId: string }> }) {
  try {
    const { workspace } = await requireWorkspace('VIEWER');
    const { invoiceId } = await params;

    const invoice = await db.invoice.findFirst({
      where: { id: invoiceId, workspaceId: workspace.id },
      select: { document: { select: { storageKey: true, fileName: true, mimeType: true } } },
    });
    if (!invoice) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const { storageKey, fileName, mimeType } = invoice.document;
    const storage = getStorage();

    const signedUrl = await storage.createDownloadUrl(storageKey, fileName, mimeType);
    if (signedUrl) {
      return NextResponse.redirect(signedUrl, { status: 302, headers: { 'Cache-Control': 'private, no-store' } });
    }

    const bytes = await storage.getObject(storageKey);
    if (!bytes) return NextResponse.json({ error: 'File missing' }, { status: 404 });
    return new NextResponse(bytes as unknown as BodyInit, {
      headers: {
        'Content-Type': mimeType,
        'Content-Disposition': `inline; filename="${fileName.replace(/["\\\r\n]/g, '_')}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return errorResponse(error, 'Invoice document error:');
  }
}
