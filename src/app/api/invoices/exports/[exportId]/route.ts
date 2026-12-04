import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { getExportDownload } from '@/modules/invoices/export';

export const runtime = 'nodejs';

// Downloads an export. Exports hold financial data, so Operators and above only;
// every download is audited.
export async function GET(_req: Request, { params }: { params: Promise<{ exportId: string }> }) {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const { exportId } = await params;
    const download = await getExportDownload(ctx, exportId);

    if (download.kind === 'redirect') {
      return NextResponse.redirect(download.url, { status: 302, headers: { 'Cache-Control': 'private, no-store' } });
    }
    return new NextResponse(download.bytes as unknown as BodyInit, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${download.fileName}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return errorResponse(error, 'Invoice export download error:');
  }
}
