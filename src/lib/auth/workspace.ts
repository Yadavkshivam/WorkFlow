import 'server-only';
import { auth, clerkClient } from '@clerk/nextjs/server';
import { Prisma, type Workspace, type WorkspaceRole } from '@prisma/client';
import { db } from '@/lib/db';
import { ForbiddenError, QuotaExceededError, UnauthorizedError } from '@/lib/errors';
import { currentRole, lockPerson } from './membership';
import { hasRole, orgWorkspaceSlug, personalWorkspaceSlug, roleFromClerkOrgRole } from './roles';
import { assertSeatAvailable, noteRefusedMember } from '@/modules/billing/seats';

export { ForbiddenError, UnauthorizedError };

export type WorkspaceContext = {
  userId: string;
  workspace: Workspace;
  role: WorkspaceRole;
};

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

async function resolvePersonalWorkspace(userId: string): Promise<WorkspaceContext> {
  let workspace = await db.workspace.findUnique({ where: { personalOwnerId: userId } });

  if (!workspace) {
    try {
      workspace = await db.workspace.create({
        data: {
          name: 'Personal workspace',
          slug: personalWorkspaceSlug(userId),
          personalOwnerId: userId,
          members: { create: { clerkUserId: userId, role: 'OWNER' } },
        },
      });
    } catch (error) {
      // Two first requests raced; the other one created it.
      if (!isUniqueViolation(error)) throw error;
      workspace = await db.workspace.findUniqueOrThrow({ where: { personalOwnerId: userId } });
    }
  }

  return { userId, workspace, role: 'OWNER' };
}

async function fetchOrgName(orgId: string) {
  try {
    const client = await clerkClient();
    const org = await client.organizations.getOrganization({ organizationId: orgId });
    return org.name;
  } catch {
    return null;
  }
}

async function resolveOrgWorkspace(
  userId: string,
  orgId: string,
  orgRole: string | null | undefined,
  orgSlug: string | null | undefined,
  issuedAt: Date | null
): Promise<WorkspaceContext> {
  let workspace = await db.workspace.findUnique({ where: { clerkOrgId: orgId } });

  if (!workspace) {
    const slug = orgWorkspaceSlug(orgId, orgSlug);
    try {
      workspace = await db.workspace.create({
        data: {
          name: (await fetchOrgName(orgId)) ?? slug,
          slug,
          clerkOrgId: orgId,
        },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      workspace = await db.workspace.findUnique({ where: { clerkOrgId: orgId } });
      // The slug is taken by a different workspace; refuse rather than attach.
      if (!workspace) throw new ForbiddenError('This workspace can\'t be opened: another one already uses its address. Ask its owner to change the address of the organization.');
    }
  }

  if (workspace.deletedAt) {
    throw new ForbiddenError('This workspace was deleted by its owner.');
  }

  // The role in the verified Clerk session is authoritative; mirror it locally
  // so members can be listed without calling Clerk.
  const said = roleFromClerkOrgRole(orgRole);
  const where = { workspaceId_clerkUserId: { workspaceId: workspace.id, clerkUserId: userId } };
  const member = await db.member.findUnique({ where, select: { role: true } });
  if (member?.role === said) return { userId, workspace, role: said };

  // Unless Clerk has told us something else since the session token was made.
  const { id: workspaceId } = workspace;
  const role = await db.$transaction(async (tx) => {
    await lockPerson(tx, userId);
    const now = await currentRole(tx, { clerkOrgId: orgId, clerkUserId: userId, role: said, issuedAt });
    if (now === null) return null;
    const existing = await tx.member.findUnique({ where, select: { role: true } });
    // A new member must fit within the plan's seats; the org owner always gets in.
    if (!existing && now !== 'OWNER') await assertSeatAvailable(workspaceId, tx);
    if (existing?.role !== now) await tx.member.upsert({ where, update: { role: now }, create: { workspaceId, clerkUserId: userId, role: now } });
    return now;
  }).catch(async (error) => {
    if (error instanceof QuotaExceededError) await noteRefusedMember(workspaceId, userId);
    throw error;
  });
  if (role === null) throw new ForbiddenError('You are not a member of this workspace any more.');

  return { userId, workspace, role };
}

/**
 * The workspace the signed-in user is acting in: their active Clerk
 * Organization if one is selected, otherwise their personal workspace.
 * Every business query must be scoped to `workspace.id` from this result.
 */
export async function getActiveWorkspace(): Promise<WorkspaceContext> {
  const { userId, orgId, orgRole, orgSlug, sessionClaims } = await auth();
  if (!userId) throw new UnauthorizedError();

  if (orgId) {
    return resolveOrgWorkspace(userId, orgId, orgRole, orgSlug, typeof sessionClaims?.iat === 'number' ? new Date(sessionClaims.iat * 1000) : null);
  }

  return resolvePersonalWorkspace(userId);
}

export async function requireWorkspace(minRole: WorkspaceRole = 'VIEWER'): Promise<WorkspaceContext> {
  const context = await getActiveWorkspace();
  if (!hasRole(context.role, minRole)) {
    throw new ForbiddenError(`Requires ${minRole} role or higher`);
  }
  return context;
}
