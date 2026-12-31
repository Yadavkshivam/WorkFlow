import 'server-only';
import { Prisma, type Lead } from '@prisma/client';
import { db } from '@/lib/db';
import { incrementUsage } from '@/lib/usage';
import { emailKey, type LeadInput } from './schemas';
import { enqueueLeadQualification } from './qualification';
import { assertWithinQuota } from '@/modules/billing/quota';
import { cut } from '@/lib/text';

export type LeadOrigin = {
  source: 'manual' | 'form' | 'webhook' | 'workflow';
  sourceId?: string | null;
  externalId?: string | null;
  actorId?: string | null; // signed-in user for manual leads
  ownerId?: string | null;
};

export type IntakeResult = { lead: Lead; created: boolean; dedupedBy: 'external_id' | 'email' | null };

async function findExisting(workspaceId: string, input: LeadInput, origin: LeadOrigin) {
  if (origin.sourceId && origin.externalId) {
    const byExternal = await db.lead.findUnique({
      where: { workspaceId_sourceId_externalId: { workspaceId, sourceId: origin.sourceId, externalId: origin.externalId } },
    });
    if (byExternal) return { lead: byExternal, dedupedBy: 'external_id' as const };
  }
  const key = emailKey(input.email);
  if (key) {
    const byEmail = await db.lead.findUnique({ where: { workspaceId_emailKey: { workspaceId, emailKey: key } } });
    if (byEmail) return { lead: byEmail, dedupedBy: 'email' as const };
  }
  return null;
}

async function mergeIntoExisting(workspaceId: string, existing: Lead, input: LeadInput, origin: LeadOrigin, dedupedBy: 'external_id' | 'email') {
  // A retried webhook delivery is a no-op; a repeat submission by email fills gaps and is logged.
  if (dedupedBy === 'external_id') return existing;

  const [lead] = await db.$transaction([
    db.lead.update({
      where: { id: existing.id },
      data: {
        company: existing.company ?? input.company,
        phone: existing.phone ?? input.phone,
      },
    }),
    db.leadEvent.create({
      data: {
        workspaceId,
        leadId: existing.id,
        type: 'repeat_submission',
        actorId: origin.actorId ?? null,
        data: { source: origin.source, message: input.message ? cut(input.message, 2000) : null },
      },
    }),
  ]);
  return lead;
}

/**
 * Single entry point for new leads from every channel. De-duplicates by the
 * sender's external id (webhook retries) and by email within the workspace,
 * then queues AI qualification for genuinely new leads.
 */
export async function createLead(workspaceId: string, input: LeadInput, origin: LeadOrigin): Promise<IntakeResult> {
  const existing = await findExisting(workspaceId, input, origin);
  if (existing) {
    const lead = await mergeIntoExisting(workspaceId, existing.lead, input, origin, existing.dedupedBy);
    return { lead, created: false, dedupedBy: existing.dedupedBy };
  }

  // Only genuinely new leads count toward the plan; repeats were merged above.
  await assertWithinQuota(workspaceId, 'leads');

  try {
    const lead = await db.$transaction(async (tx) => {
      const created = await tx.lead.create({
        data: {
          workspaceId,
          source: origin.source,
          sourceId: origin.sourceId ?? null,
          externalId: origin.externalId ?? null,
          name: input.name,
          email: input.email,
          emailKey: emailKey(input.email),
          company: input.company,
          phone: input.phone,
          message: input.message,
          ownerId: origin.ownerId ?? null,
          createdById: origin.actorId ?? null,
        },
      });
      await tx.leadEvent.create({
        data: { workspaceId, leadId: created.id, type: 'created', actorId: origin.actorId ?? null, data: { source: origin.source } },
      });
      await incrementUsage(workspaceId, { leads: 1 }, tx);
      return created;
    });

    await enqueueLeadQualification(lead.id, workspaceId);
    return { lead, created: true, dedupedBy: null };
  } catch (error) {
    // Two submissions raced past the lookup; the unique index picked a winner.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const winner = await findExisting(workspaceId, input, origin);
      if (winner) {
        const lead = await mergeIntoExisting(workspaceId, winner.lead, input, origin, winner.dedupedBy);
        return { lead, created: false, dedupedBy: winner.dedupedBy };
      }
    }
    throw error;
  }
}
