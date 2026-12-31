import { NextResponse, type NextRequest } from 'next/server';
import { verifyWebhook } from '@clerk/nextjs/webhooks';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { orgWorkspaceSlug, roleFromClerkOrgRole } from '@/lib/auth/roles';
import { logger } from '@/lib/logger';
import { currentRole, lockPerson, noteChange } from '@/lib/auth/membership';
import { disconnectLeaver, disconnectPerson } from '@/modules/apps/chrome';
import { assertSeatAvailable } from '@/modules/billing/seats';
import { QuotaExceededError } from '@/lib/errors';

export const runtime = 'nodejs';

const ACTOR = 'system:clerk';

async function upsertOrgWorkspace(org: { id: string; name: string; slug?: string | null }) {
  return db.workspace.upsert({
    where: { clerkOrgId: org.id },
    update: { name: org.name },
    create: { clerkOrgId: org.id, name: org.name, slug: orgWorkspaceSlug(org.id, org.slug) },
  });
}

// Keeps Workspace/Member rows in step with Clerk Organizations. Requests are
// verified with CLERK_WEBHOOK_SIGNING_SECRET; /api/webhooks is public in proxy.ts.
export async function POST(req: NextRequest) {
  let evt;
  try {
    evt = await verifyWebhook(req);
  } catch {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  // When it happened, not when it arrived: deliveries can be late or out of order.
  const changedAt = new Date(evt.timestamp || Date.now());

  try {
    switch (evt.type) {
      case 'organization.created':
      case 'organization.updated': {
        await upsertOrgWorkspace(evt.data);
        break;
      }

      case 'organization.deleted': {
        if (!evt.data.id) break;
        // Soft delete: data stays until the retention job (not built yet) removes it.
        const workspace = await db.workspace.findUnique({ where: { clerkOrgId: evt.data.id } });
        if (!workspace || workspace.deletedAt) break;
        await db.$transaction(async (tx) => {
          await tx.workspace.update({ where: { id: workspace.id }, data: { deletedAt: new Date() } });
          await recordAudit(
            { workspaceId: workspace.id, actorId: ACTOR, action: 'workspace.deleted', targetType: 'workspace', targetId: workspace.id },
            tx
          );
        });
        break;
      }

      case 'organizationMembership.created':
      case 'organizationMembership.updated': {
        const userId = evt.data.public_user_data?.user_id;
        if (!userId) break;
        const workspace = await upsertOrgWorkspace(evt.data.organization);
        const role = roleFromClerkOrgRole(evt.data.role);
        const news = await db.$transaction(async (tx) => {
          await lockPerson(tx, userId);
          return noteChange(tx, { clerkOrgId: evt.data.organization.id, clerkUserId: userId, role, changedAt });
        });
        if (!news) break;
        // Any event that would add a new member (created, or an updated event for
        // someone refused earlier) must fit within the plan's seats.
        if (role !== 'OWNER') {
          const existing = await db.member.findUnique({ where: { workspaceId_clerkUserId: { workspaceId: workspace.id, clerkUserId: userId } } });
          if (!existing) {
            try {
              await assertSeatAvailable(workspace.id);
            } catch (error) {
              if (!(error instanceof QuotaExceededError)) throw error;
              // Keep Clerk as the source of membership, but record the refusal;
              // the person is blocked when they open the workspace.
              await recordAudit({ workspaceId: workspace.id, actorId: ACTOR, action: 'member.seat_limit_reached', targetType: 'member', targetId: userId });
              break;
            }
          }
        }
        await db.$transaction(async (tx) => {
          await lockPerson(tx, userId);
          // Removed while the seats were counted?
          if ((await currentRole(tx, { clerkOrgId: evt.data.organization.id, clerkUserId: userId, role, issuedAt: changedAt })) !== role) return;
          await tx.member.upsert({
            where: { workspaceId_clerkUserId: { workspaceId: workspace.id, clerkUserId: userId } },
            update: { role },
            create: { workspaceId: workspace.id, clerkUserId: userId, role },
          });
          await recordAudit(
            {
              workspaceId: workspace.id,
              actorId: ACTOR,
              action: evt.type === 'organizationMembership.created' ? 'member.added' : 'member.role_changed',
              targetType: 'member',
              targetId: userId,
              meta: { role },
            },
            tx
          );
        });
        break;
      }

      case 'organizationMembership.deleted': {
        const userId = evt.data.public_user_data?.user_id;
        if (!userId) break;
        const workspace = await db.workspace.findUnique({ where: { clerkOrgId: evt.data.organization.id } });
        await db.$transaction(async (tx) => {
          await lockPerson(tx, userId);
          const news = await noteChange(tx, { clerkOrgId: evt.data.organization.id, clerkUserId: userId, role: null, changedAt });
          if (!news || !workspace) return;
          await tx.member.deleteMany({ where: { workspaceId: workspace.id, clerkUserId: userId } });
          // Someone who left must stop getting this workspace's lead reminders,
          // and leads' replies must stop going to them.
          await tx.reminder.updateMany({ where: { workspaceId: workspace.id, ownerId: userId, status: 'SCHEDULED' }, data: { status: 'CANCELLED' } });
          await tx.lead.updateMany({ where: { workspaceId: workspace.id, ownerId: userId }, data: { ownerId: null } });
          await tx.followUpDraft.updateMany({ where: { workspaceId: workspace.id, scheduledById: userId }, data: { scheduledById: null } });
          const chromesDisconnected = await disconnectLeaver(tx, workspace.id, userId);
          await recordAudit(
            { workspaceId: workspace.id, actorId: ACTOR, action: 'member.removed', targetType: 'member', targetId: userId, meta: { chromesDisconnected } },
            tx
          );
        });
        break;
      }

      case 'user.deleted': {
        // The account is gone, so its Chrome extensions stop too. Teams also get organizationMembership.deleted.
        const userId = evt.data.id;
        if (!userId) break;
        await db.$transaction(async (tx) => {
          await lockPerson(tx, userId);
          await noteChange(tx, { clerkUserId: userId, role: null, changedAt });
          await disconnectPerson(tx, userId);
        });
        break;
      }

      default:
        break;
    }
  } catch (error) {
    logger.error('Clerk webhook handling failed', { type: evt.type, error });
    // 500 makes Clerk (Svix) retry the delivery.
    return NextResponse.json({ error: 'Webhook handling failed' }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
