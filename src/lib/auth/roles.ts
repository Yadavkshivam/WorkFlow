import { createHash } from 'node:crypto';
import type { WorkspaceRole } from '@prisma/client';

const ROLE_RANK: Record<WorkspaceRole, number> = {
  VIEWER: 0,
  OPERATOR: 1,
  ADMIN: 2,
  OWNER: 3,
};

export function hasRole(role: WorkspaceRole, minRole: WorkspaceRole) {
  return ROLE_RANK[role] >= ROLE_RANK[minRole];
}

// Clerk's default roles are org:admin and org:member. org:owner / org:viewer /
// org:operator are optional custom roles. Anything unrecognised gets the least
// privilege rather than a guess.
export function roleFromClerkOrgRole(orgRole?: string | null): WorkspaceRole {
  switch (orgRole) {
    case 'org:owner':
      return 'OWNER';
    case 'org:admin':
      return 'ADMIN';
    case 'org:member':
    case 'org:operator':
      return 'OPERATOR';
    default:
      return 'VIEWER';
  }
}

// Must match the backfill formula in
// prisma/migrations/20261025000000_workspaces/migration.sql.
export function personalWorkspaceSlug(userId: string) {
  return `personal-${createHash('md5').update(userId).digest('hex').slice(0, 10)}`;
}

export function orgWorkspaceSlug(orgId: string, orgSlug?: string | null) {
  return orgSlug || `org-${createHash('md5').update(orgId).digest('hex').slice(0, 10)}`;
}
