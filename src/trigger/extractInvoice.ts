import { task } from "@trigger.dev/sdk/v3";
import { recordJobFailure } from "@/lib/jobs";
import { extractInvoice } from "@/modules/invoices/extraction";

export const extractInvoiceTask = task({
  id: "extract-invoice",
  maxDuration: 300,
  retry: {
    maxAttempts: 3,
    minTimeoutInMs: 5_000,
    maxTimeoutInMs: 60_000,
    factor: 3,
  },
  // After the last retry: add it to the dead-letter list (Activity page).
  onFailure: async ({ payload, error, ctx }) => {
    await recordJobFailure(
      { job: "extract-invoice", workspaceId: payload.workspaceId, targetType: "invoice", targetId: payload.invoiceId, payload },
      error,
      ctx.attempt.number,
    );
  },
  run: async (payload: { invoiceId: string; workspaceId: string }) => {
    // extractInvoice re-checks that the invoice belongs to the workspace.
    await extractInvoice(payload.invoiceId, payload.workspaceId);
    return { invoiceId: payload.invoiceId };
  },
});
