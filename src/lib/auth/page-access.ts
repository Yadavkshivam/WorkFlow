import 'server-only';
import type { WorkspaceRole } from '@prisma/client';
import { QuotaExceededError } from '@/lib/errors';
import { hasRole } from './roles';
import { ForbiddenError, getActiveWorkspace, type WorkspaceContext } from './workspace';

export type AccessProblem = { reason: 'workspace' | 'role'; text: string };

const WHO: Record<WorkspaceRole, string> = { VIEWER: 'Members', OPERATOR: 'Operators and Admins', ADMIN: 'Admins', OWNER: 'Owners' };

/**
 * For pages: the workspace, or in words why this person can't use it or the
 * page. Pages show that (AccessNotice) instead of throwing: a thrown error is a
 * crash page, and Next.js keeps its message from people in production.
 */
export async function pageAccess(minRole: WorkspaceRole = 'VIEWER'): Promise<{ ctx: WorkspaceContext; problem: null } | { ctx: null; problem: AccessProblem }> {
  let ctx: WorkspaceContext;
  try {
    ctx = await getActiveWorkspace();
  } catch (error) {
    if (!(error instanceof QuotaExceededError || error instanceof ForbiddenError)) throw error;
    return { ctx: null, problem: { reason: 'workspace', text: error.message } };
  }
  if (hasRole(ctx.role, minRole)) return { ctx, problem: null };
  return { ctx: null, problem: { reason: 'role', text: `Only ${WHO[minRole]} can see this page. Your role in this workspace is ${ctx.role.toLowerCase()}. Ask an Admin for access.` } };
}
