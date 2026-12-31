import 'server-only';
import { tasks } from '@trigger.dev/sdk/v3';
import { db } from '@/lib/db';
import { incrementUsage } from '@/lib/usage';
import { getLeadAI, LeadAIError } from '@/integrations/ai/lead-ai';
import type { qualifyLeadTask } from '@/trigger/qualifyLead';
import { inlineJobAttempts, runInBackground } from '@/lib/background';
import { resolveJobFailures } from '@/lib/jobs';
import { assertWithinQuota } from '@/modules/billing/quota';
import { QuotaExceededError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { cut } from '@/lib/text';

/**
 * Scores a lead against the workspace's ideal-customer profile. The AI only
 * fills score/label/reason; it never changes the stage or owner.
 */
export async function qualifyLead(leadId: string, workspaceId: string) {
  const lead = await db.lead.findFirst({
    where: { id: leadId, workspaceId },
    include: { workspace: { select: { icpText: true } } },
  });
  if (!lead) throw new Error(`Lead ${leadId} not found in workspace ${workspaceId}`);

  try {
    try {
      await assertWithinQuota(workspaceId, 'aiCalls');
    } catch (error) {
      if (error instanceof QuotaExceededError) throw new LeadAIError(error.message);
      throw error;
    }
    const result = await getLeadAI().qualify({
      lead: {
        name: lead.name,
        email: lead.email,
        company: lead.company,
        phone: lead.phone,
        message: lead.message,
        source: lead.source,
        stage: lead.stage,
      },
      idealCustomer: lead.workspace.icpText,
    });
    await incrementUsage(workspaceId, { aiCalls: 1, tokens: result.tokens });

    const score = Math.max(0, Math.min(100, Math.round(result.score)));
    await db.$transaction([
      db.lead.updateMany({
        where: { id: leadId, workspaceId },
        data: {
          score,
          label: result.label,
          qualificationReason: cut(result.reason, 1000),
          qualificationStatus: 'DONE',
          qualificationError: null,
        },
      }),
      db.leadEvent.create({
        data: { workspaceId, leadId, type: 'qualified', data: { score, label: result.label, model: result.model } },
      }),
    ]);
    await resolveJobFailures(workspaceId, 'lead', leadId);
  } catch (error) {
    const safe = error instanceof LeadAIError ? error.message : 'Qualification failed unexpectedly.';
    if (!(error instanceof LeadAIError)) logger.error('Lead qualification failed', { leadId, error });
    await db.lead.updateMany({
      where: { id: leadId, workspaceId },
      data: { qualificationStatus: 'FAILED', qualificationError: safe },
    });
    if (!(error instanceof LeadAIError) || error.retryable) throw error;
  }
}

export async function enqueueLeadQualification(leadId: string, workspaceId: string) {
  await db.lead.updateMany({
    where: { id: leadId, workspaceId },
    data: { qualificationStatus: 'PENDING', qualificationError: null },
  });

  if (process.env.TRIGGER_PROJECT_REF) {
    await tasks.trigger<typeof qualifyLeadTask>('qualify-lead', { leadId, workspaceId });
    return;
  }

  runInBackground(`Inline lead qualification ${leadId}`, () => qualifyLead(leadId, workspaceId), {
    attempts: inlineJobAttempts(),
    deadLetter: { job: 'qualify-lead', workspaceId, targetType: 'lead', targetId: leadId, payload: { leadId, workspaceId } },
  });
}
