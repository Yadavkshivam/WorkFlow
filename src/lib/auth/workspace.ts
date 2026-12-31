import 'server-only';
import { auth, clerkClient } from '@clerk/nextjs/server';
import { Prisma, type Workspace, type WorkspaceRole } from '@prisma/client';
import { db } from '@/lib/db';
import { ForbiddenError, QuotaExceededError, UnauthorizedError } from '@/lib/errors';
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
  orgSlug: string | null | undefined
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
  const role = roleFromClerkOrgRole(orgRole);
  const member = await db.member.findUnique({
    where: { workspaceId_clerkUserId: { workspaceId: workspace.id, clerkUserId: userId } },
    select: { role: true },
  });

  // A new member must fit within the plan's seats; the org owner always gets in.
  if (!member && role !== 'OWNER') {
    try {
      await assertSeatAvailable(workspace.id);
    } catch (error) {
      if (error instanceof QuotaExceededError) await noteRefusedMember(workspace.id, userId);
      throw error;
    }
  }

  if (!member || member.role !== role) {
    await db.member.upsert({
      where: { workspaceId_clerkUserId: { workspaceId: workspace.id, clerkUserId: userId } },
      update: { role },
      create: { workspaceId: workspace.id, clerkUserId: userId, role },
    });
  }

  return { userId, workspace, role };
}

/**
 * The workspace the signed-in user is acting in: their active Clerk
 * Organization if one is selected, otherwise their personal workspace.
 * Every business query must be scoped to `workspace.id` from this result.
 */
export async function getActiveWorkspace(): Promise<WorkspaceContext> {
  const { userId, orgId, orgRole, orgSlug } = await auth();
  if (!userId) throw new UnauthorizedError();

  if (orgId) {
    return resolveOrgWorkspace(userId, orgId, orgRole, orgSlug);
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
