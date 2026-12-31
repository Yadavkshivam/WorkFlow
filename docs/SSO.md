# Single sign-on (SAML / OIDC)

NextFlow signs people in through Clerk, so enterprise SSO is a Clerk setting,
not app code. The app only trusts the verified Clerk session, so nothing else
changes when a customer turns SSO on.

## Turn it on for a customer
1. Clerk Dashboard → **Configure → SSO connections → Add connection**:
   *For specific domains or organizations*, choose SAML (Okta, Entra ID,
   Google Workspace, custom) or OIDC.
2. Enter the customer's domain (e.g. `customer.com`) and link it to their
   Clerk **Organization** (the one behind their NextFlow team workspace).
3. Give the customer's IT admin the ACS URL and Entity ID Clerk shows, and
   paste back their IdP metadata URL (or upload the XML).
4. Optional: **Enforce** the connection so people with that email domain can
   only sign in through their IdP; turn on JIT provisioning so new employees
   join the organization on first sign-in.
5. Test with one user from the domain before enforcing.

## How it maps to NextFlow
- Organization membership → workspace membership; the Clerk org role →
  NextFlow role (`org:admin` → Admin, `org:member` → Operator; optional custom
  roles `org:owner` and `org:viewer`, see `src/lib/auth/roles.ts`).
- Seat limits still apply: a JIT-provisioned person beyond the plan's seats is
  refused until the owner upgrades or removes someone (`src/modules/billing/seats.ts`).
- Removing someone in the IdP signs them out at their next session refresh;
  Clerk then sends `organizationMembership.deleted` and the member row is removed.
- SCIM directory sync: available in Clerk on supported plans; no app changes needed.

## Plan
SSO connections need a paid Clerk plan. Offer SSO on NextFlow's top plan, or as
an add-on, to cover that cost.
