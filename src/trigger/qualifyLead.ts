import { task } from "@trigger.dev/sdk/v3";
import { qualifyLead } from "@/modules/leads/qualification";

export const qualifyLeadTask = task({
  id: "qualify-lead",
  maxDuration: 120,
  retry: {
    maxAttempts: 3,
    minTimeoutInMs: 5_000,
    maxTimeoutInMs: 60_000,
    factor: 3,
  },
  run: async (payload: { leadId: string; workspaceId: string }) => {
    // qualifyLead re-checks that the lead belongs to the workspace.
    await qualifyLead(payload.leadId, payload.workspaceId);
    return { leadId: payload.leadId };
  },
});
