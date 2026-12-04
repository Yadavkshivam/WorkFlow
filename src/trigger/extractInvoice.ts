import { task } from "@trigger.dev/sdk/v3";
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
  run: async (payload: { invoiceId: string; workspaceId: string }) => {
    // extractInvoice re-checks that the invoice belongs to the workspace.
    await extractInvoice(payload.invoiceId, payload.workspaceId);
    return { invoiceId: payload.invoiceId };
  },
});
