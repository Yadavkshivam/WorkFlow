/**
 * @jest-environment node
 */
import { hasRole, orgWorkspaceSlug, personalWorkspaceSlug, roleFromClerkOrgRole } from '../roles';

describe('workspace roles', () => {
  it('ranks roles OWNER > ADMIN > OPERATOR > VIEWER', () => {
    expect(hasRole('OWNER', 'ADMIN')).toBe(true);
    expect(hasRole('ADMIN', 'OPERATOR')).toBe(true);
    expect(hasRole('OPERATOR', 'OPERATOR')).toBe(true);
    expect(hasRole('VIEWER', 'OPERATOR')).toBe(false);
    expect(hasRole('OPERATOR', 'ADMIN')).toBe(false);
  });

  it('maps Clerk org roles and defaults unknown roles to VIEWER', () => {
    expect(roleFromClerkOrgRole('org:owner')).toBe('OWNER');
    expect(roleFromClerkOrgRole('org:admin')).toBe('ADMIN');
    expect(roleFromClerkOrgRole('org:member')).toBe('OPERATOR');
    expect(roleFromClerkOrgRole('org:viewer')).toBe('VIEWER');
    expect(roleFromClerkOrgRole('org:something_custom')).toBe('VIEWER');
    expect(roleFromClerkOrgRole(null)).toBe('VIEWER');
  });

  it('builds personal slugs with the same formula as the backfill migration', () => {
    // Value produced by Postgres: 'personal-' || left(md5('user_A'), 10)
    expect(personalWorkspaceSlug('user_A')).toBe('personal-6b1227bddf');
  });

  it('uses the Clerk org slug when present', () => {
    expect(orgWorkspaceSlug('org_1', 'acme')).toBe('acme');
    expect(orgWorkspaceSlug('org_1', null)).toMatch(/^org-[0-9a-f]{10}$/);
  });
});
