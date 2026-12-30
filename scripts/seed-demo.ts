/**
 * Fills one workspace with realistic demo data, through the app's own
 * business functions (upload → extraction → review, purchase-order import,
 * lead intake with qualification), so the demo behaves like real use.
 *
 *   npm run seed:demo -- --user user_123            # your personal workspace
 *   npm run seed:demo -- --workspace acme           # an existing workspace slug
 *
 * Local database only, unless SEED_ALLOW_REMOTE=1 (for a staging demo).
 * Never runs with NODE_ENV=production. Uses AI_PROVIDER=mock and local file
 * storage, so it costs nothing and needs no keys. Safe to run twice: it skips
 * documents it already uploaded and merges leads by email.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

process.env.AI_PROVIDER = 'mock';
process.env.BACKGROUND_JOB_ATTEMPTS ??= '1';
delete process.env.TRIGGER_PROJECT_REF; // run AI work inline
delete process.env.R2_BUCKET; // local storage

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed with NODE_ENV=production.');
  const url = process.env.DATABASE_URL ?? '';
  const isLocal = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
  if (!isLocal && process.env.SEED_ALLOW_REMOTE !== '1') {
    throw new Error('DATABASE_URL is not local. Set SEED_ALLOW_REMOTE=1 to seed a staging database (never production).');
  }

  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const userId = flag('--user');
  const slug = flag('--workspace');
  if (!userId && !slug) throw new Error('Pass --user <clerk user id> or --workspace <slug>.');

  const { db } = await import('@/lib/db');
  const { personalWorkspaceSlug } = await import('@/lib/auth/roles');
  const { createUploadSlots, storeLocalUpload, registerUploadedDocuments, saveInvoiceReview } = await import('@/modules/invoices/service');
  const { importPurchaseOrdersCsv } = await import('@/modules/purchases/service');
  const { createLead } = await import('@/modules/leads/intake');
  const { buildSampleWorkflowGraph } = await import('@/lib/sample-workflow');
  const { asJson } = await import('@/lib/json');
  const { settleBackgroundJobs } = await import('@/test-utils/settle');

  // Workspace: an existing one, or the user's personal workspace.
  let workspace = slug ? await db.workspace.findUnique({ where: { slug } }) : await db.workspace.findUnique({ where: { personalOwnerId: userId! } });
  if (!workspace && userId) {
    workspace = await db.workspace.create({
      data: { name: 'Personal workspace', slug: personalWorkspaceSlug(userId), personalOwnerId: userId, members: { create: { clerkUserId: userId, role: 'OWNER' } } },
    });
  }
  if (!workspace) throw new Error(`Workspace "${slug}" not found.`);
  // Demo data needs more than the Free plan's monthly limits.
  workspace = await db.workspace.update({ where: { id: workspace.id }, data: { plan: 'growth', planStatus: workspace.planStatus ?? 'active' } });
  const owner = await db.member.findFirst({ where: { workspaceId: workspace.id }, orderBy: { createdAt: 'asc' } });
  const ctx = { userId: owner?.clerkUserId ?? userId ?? 'seed', workspace, role: 'OWNER' as const };
  console.log(`Seeding ${workspace.name} (${workspace.slug})`);

  // Purchase orders (so invoices can match them).
  const poCsv = [
    'po_number,vendor,currency,order_date,description,quantity,unit_price',
    'PO-7731,Northwind Office Supply Co.,USD,2026-02-25,A4 copy paper (box),10,24',
    'PO-7731,Northwind Office Supply Co.,USD,2026-02-25,Toner cartridge black,4,62.5',
    'PO-7731,Northwind Office Supply Co.,USD,2026-02-25,Delivery,1,15',
    'PO 5521,Fern & Hollow Design Ltd,GBP,2026-01-15,Brand identity workshop,1,2400',
    'PO 5521,Fern & Hollow Design Ltd,GBP,2026-01-15,Logo files and guidelines,1,800',
    '4410-B,Cedar Street Catering,USD,2026-01-10,Event catering,1,1800',
  ].join('\n');
  const poResult = await importPurchaseOrdersCsv(ctx, poCsv);
  console.log('Purchase orders:', JSON.stringify(poResult).slice(0, 160));

  // Invoices: the labelled eval samples go through the real upload pipeline,
  // then a "reviewer" fills in the correct values (the mock AI returns placeholder data).
  const evalDir = path.join(process.cwd(), 'evals', 'invoices');
  const labels = JSON.parse(readFileSync(path.join(evalDir, 'labels.json'), 'utf8')) as Record<string, Record<string, unknown>>;
  const invoices = Object.entries(labels).filter(([, label]) => label.isInvoice);
  const files = invoices.map(([file]) => ({ file, bytes: new Uint8Array(readFileSync(path.join(evalDir, 'samples', file))) }));
  const slots = await createUploadSlots(ctx, { files: files.map(({ file, bytes }) => ({ name: file, size: bytes.byteLength, type: 'application/pdf' })) });
  const ready: string[] = [];
  for (const [i, slot] of slots.entries()) {
    if (!slot.ok) continue;
    await storeLocalUpload(ctx, slot.documentId, files[i].bytes);
    ready.push(slot.documentId);
  }
  const registered = ready.length ? await registerUploadedDocuments(ctx, ready) : [];
  await settleBackgroundJobs(30_000);
  let reviewed = 0;
  for (const result of registered) {
    if (result.status !== 'queued') continue;
    const document = await db.document.findUnique({ where: { id: result.documentId } });
    const label = labels[document?.fileName ?? ''];
    const invoice = await db.invoice.findUnique({ where: { id: result.invoiceId } });
    if (!label || !invoice || invoice.status !== 'NEEDS_REVIEW') continue;
    const s = (key: string) => (label[key] == null ? null : String(label[key]));
    await saveInvoiceReview(ctx, invoice.id, {
      version: invoice.version,
      vendorName: s('vendorName'), invoiceNumber: s('invoiceNumber'), poNumber: s('poNumber'),
      invoiceDate: s('invoiceDate'), dueDate: s('dueDate'), currency: s('currency'),
      subtotal: s('subtotal'), taxTotal: s('taxTotal'), total: s('total'),
      lines: [{ description: 'See attached invoice', quantity: '1', unitPrice: s('subtotal') ?? s('total'), taxRate: null, amount: s('subtotal') ?? s('total') }],
    });
    reviewed += 1;
  }
  console.log(`Invoices: ${registered.length} uploaded (${registered.filter((r) => r.status === 'duplicate').length} already there), ${reviewed} reviewed`);

  // Leads across the pipeline.
  const leads = [
    { name: 'Maya Chen', email: 'maya.chen@example.com', company: 'Brightpath Clinics', message: 'We process ~400 supplier invoices a month and want approvals in one place. Can we see a demo this week?', stage: 'QUALIFIED' },
    { name: 'Tom Okafor', email: 'tom@example.org', company: 'Okafor Builders', message: 'Pricing for 5 users?', stage: 'CONTACTED' },
    { name: 'Lena Fischer', email: 'lena.fischer@example.net', company: 'Fischer & Co', message: 'Do you integrate with our accounting export (CSV)?', stage: 'NEW' },
    { name: 'Raj Patel', email: 'raj.patel@example.com', company: 'Patel Retail', message: 'Interested in lead follow-up automation for 3 stores.', stage: 'PROPOSAL' },
    { name: 'Ana Souza', email: 'ana@example.com', company: null, message: 'just browsing', stage: 'NEW' },
    { name: 'Chris Morgan', email: 'chris.morgan@example.com', company: 'Morgan Legal', message: 'Signed! Please send onboarding steps.', stage: 'WON' },
  ] as const;
  for (const lead of leads) {
    const { lead: saved } = await createLead(workspace.id, { name: lead.name, email: lead.email, company: lead.company, phone: null, message: lead.message }, { source: 'manual', actorId: ctx.userId, ownerId: ctx.userId });
    await db.lead.update({ where: { id: saved.id }, data: { stage: lead.stage } });
  }
  await settleBackgroundJobs(30_000);
  console.log(`Leads: ${leads.length}`);

  // One example workflow on the canvas.
  if ((await db.workflow.count({ where: { workspaceId: workspace.id } })) === 0) {
    const { name, nodes, edges } = buildSampleWorkflowGraph();
    await db.workflow.create({ data: { workspaceId: workspace.id, userId: ctx.userId, name, nodes: asJson(nodes), edges: asJson(edges) } });
    console.log('Workflow: sample created');
  }

  await db.$disconnect();
  console.log('Done. Open /w/' + workspace.slug);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
