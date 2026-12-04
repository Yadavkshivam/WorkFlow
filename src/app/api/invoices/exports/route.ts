import { NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/auth/workspace';
import { errorResponse } from '@/lib/api-errors';
import { createInvoiceExport } from '@/modules/invoices/export';

export const runtime = 'nodejs';

// Creates a CSV export of approved invoices. Send an idempotencyKey so a
// retried request returns the same export instead of a second one.
export async function POST(req: Request) {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const created = await createInvoiceExport(ctx, await req.json());
    return NextResponse.json(
      { id: created.id, format: created.format, invoiceCount: created.invoiceCount, downloadUrl: `/api/invoices/exports/${created.id}` },
      { status: 201 }
    );
  } catch (error) {
    return errorResponse(error, 'Invoice export error:');
  }
}
