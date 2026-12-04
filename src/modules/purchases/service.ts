import 'server-only';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { ConflictError, InputError, NotFoundError } from '@/lib/errors';
import type { WorkspaceContext } from '@/lib/auth/workspace';
import { documentNumberKey, parseCurrency, parseDecimal, parseIsoDate, vendorKey } from '@/modules/invoices/normalize';
import { recheckOpenInvoices } from '@/modules/invoices/checks-service';
import { parsePurchaseOrderCsv, type CsvRowError } from './csv';

export const purchaseOrderInputSchema = z.object({
  poNumber: z.string().trim().min(1).max(100),
  vendorName: z.string().trim().min(1).max(200),
  currency: z.string().trim().max(3),
  orderDate: z.string().max(10).nullable().optional(),
  lines: z
    .array(z.object({ description: z.string().trim().min(1).max(500), quantity: z.string().max(32), unitPrice: z.string().max(32) }))
    .min(1)
    .max(500),
});

export type PurchaseOrderInput = z.infer<typeof purchaseOrderInputSchema>;

function buildPurchaseOrder(input: PurchaseOrderInput) {
  const currency = parseCurrency(input.currency);
  if (!currency) throw new InputError('Currency must be a 3-letter code such as INR or USD.');
  const orderDate = input.orderDate ? parseIsoDate(input.orderDate) : null;
  if (input.orderDate && !orderDate) throw new InputError('Order date must be YYYY-MM-DD.');

  const lines = input.lines.map((line, position) => {
    const quantity = parseDecimal(line.quantity);
    const unitPrice = parseDecimal(line.unitPrice);
    if (!quantity || quantity.lte(0)) throw new InputError(`Line ${position + 1}: quantity must be a positive number.`);
    if (!unitPrice || unitPrice.isNegative()) throw new InputError(`Line ${position + 1}: unit price must be a number.`);
    return { position, description: line.description, quantity, unitPrice, amount: quantity.mul(unitPrice).toDecimalPlaces(2) };
  });

  return {
    poNumber: input.poNumber,
    poNumberKey: documentNumberKey(input.poNumber)!,
    vendorName: input.vendorName,
    vendorKey: vendorKey(input.vendorName)!,
    currency,
    orderDate,
    total: lines.reduce((sum, line) => sum.add(line.amount), new Prisma.Decimal(0)),
    lines,
  };
}

async function insertPurchaseOrder(ctx: WorkspaceContext, input: PurchaseOrderInput, source: 'form' | 'csv') {
  const po = buildPurchaseOrder(purchaseOrderInputSchema.parse(input));
  const workspaceId = ctx.workspace.id;

  try {
    return await db.$transaction(async (tx) => {
      const created = await tx.purchaseOrder.create({
        data: {
          workspaceId,
          createdById: ctx.userId,
          poNumber: po.poNumber,
          poNumberKey: po.poNumberKey,
          vendorName: po.vendorName,
          vendorKey: po.vendorKey,
          currency: po.currency,
          orderDate: po.orderDate,
          total: po.total,
          lines: { create: po.lines.map((line) => ({ ...line, workspaceId })) },
        },
      });
      await recordAudit(
        { workspaceId, actorId: ctx.userId, action: 'purchase_order.created', targetType: 'purchase_order', targetId: created.id, meta: { source, lines: po.lines.length } },
        tx
      );
      return created;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictError(`PO ${input.poNumber} already exists in this workspace.`);
    }
    throw error;
  }
}

export async function createPurchaseOrder(ctx: WorkspaceContext, input: unknown) {
  const parsed = purchaseOrderInputSchema.parse(input);
  const created = await insertPurchaseOrder(ctx, parsed, 'form');
  await recheckOpenInvoices(ctx.workspace.id, { vendorKeys: [created.vendorKey], poNumberKeys: [created.poNumberKey] });
  return created;
}

export async function importPurchaseOrdersCsv(ctx: WorkspaceContext, text: string) {
  if (text.length > 2_000_000) throw new InputError('The CSV file is larger than 2 MB.');
  const { orders, errors } = parsePurchaseOrderCsv(text);
  const rowErrors: CsvRowError[] = [...errors];
  const created: { vendorKey: string; poNumberKey: string }[] = [];

  for (const order of orders) {
    try {
      const po = await insertPurchaseOrder(ctx, order, 'csv');
      created.push({ vendorKey: po.vendorKey, poNumberKey: po.poNumberKey });
    } catch (error) {
      if (error instanceof InputError || error instanceof ConflictError) {
        rowErrors.push({ line: order.firstLine, message: error.message });
      } else {
        throw error;
      }
    }
  }

  await recheckOpenInvoices(ctx.workspace.id, {
    vendorKeys: [...new Set(created.map((po) => po.vendorKey))],
    poNumberKeys: created.map((po) => po.poNumberKey),
  });

  return { created: created.length, errors: rowErrors.sort((a, b) => a.line - b.line) };
}

export async function setPurchaseOrderStatus(ctx: WorkspaceContext, purchaseOrderId: string, status: 'OPEN' | 'CLOSED') {
  const workspaceId = ctx.workspace.id;
  const po = await db.purchaseOrder.findFirst({ where: { id: purchaseOrderId, workspaceId } });
  if (!po) throw new NotFoundError('Purchase order not found.');
  await db.$transaction(async (tx) => {
    await tx.purchaseOrder.update({ where: { id: po.id }, data: { status } });
    await recordAudit({ workspaceId, actorId: ctx.userId, action: `purchase_order.${status === 'OPEN' ? 'reopened' : 'closed'}`, targetType: 'purchase_order', targetId: po.id }, tx);
  });
  await recheckOpenInvoices(workspaceId, { vendorKeys: [po.vendorKey], poNumberKeys: [po.poNumberKey] });
}
