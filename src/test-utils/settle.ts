import { db } from '@/lib/db';

// Integration tests create leads and invoices whose AI work runs in the
// background. Wait for it before closing the database, so a late job can't
// log (or write) after the test file has finished.
export async function settleBackgroundJobs(timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const [leads, invoices] = await Promise.all([
      db.lead.count({ where: { qualificationStatus: 'PENDING' } }),
      db.invoice.count({ where: { status: { in: ['UPLOADED', 'EXTRACTING'] } } }),
    ]);
    if (leads + invoices === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
