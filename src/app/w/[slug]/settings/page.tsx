import { LocalTime } from "@/components/LocalTime";
import { OrganizationProfile } from "@clerk/nextjs";
import { db } from "@/lib/db";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { PageHeader } from "@/components/workspace/ComingSoon";
import { BillingPanel } from "@/components/billing/BillingPanel";
import { getUsageSummary } from "@/modules/billing/quota";
import { PLANS, QUOTA_LABELS, type QuotaKind } from "@/modules/billing/plans";
import { billingConfigured } from "@/modules/billing/stripe";
import { hasRole } from "@/lib/auth/roles";
import { ChromeConnections } from "@/components/apps/ChromeConnections";
import { DataControls } from "@/components/workspace/DataControls";
import { DELETION_RETENTION_DAYS } from "@/modules/workspace/lifecycle";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ billing?: string }> }) {
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;
  const { billing } = await searchParams;
  const summary = await getUsageSummary(workspace.id);

  const members = await db.member.findMany({
    where: { workspaceId: workspace.id },
    orderBy: { createdAt: "asc" },
    select: { id: true, clerkUserId: true, role: true, createdAt: true },
  });

  const isOrgWorkspace = Boolean(workspace.clerkOrgId);
  const organizationsEnabled = process.env.NEXT_PUBLIC_CLERK_ORGANIZATIONS_ENABLED === "true";

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <PageHeader title="Settings" />
      <div className="px-4 sm:px-8 py-8 max-w-5xl space-y-10">
        <section>
          <h2 className="text-lg font-semibold">Workspace</h2>
          <dl className="mt-3 grid grid-cols-[160px_1fr] gap-y-2 text-sm">
            <dt className="text-zinc-500">Name</dt>
            <dd>{workspace.name}</dd>
            <dt className="text-zinc-500">URL slug</dt>
            <dd className="font-mono text-xs">{workspace.slug}</dd>
            <dt className="text-zinc-500">Type</dt>
            <dd>{isOrgWorkspace ? "Team (Clerk organization)" : "Personal"}</dd>
            <dt className="text-zinc-500">Plan</dt>
            <dd>{workspace.plan}</dd>
            <dt className="text-zinc-500">Time zone</dt>
            <dd>{workspace.timezone}</dd>
            <dt className="text-zinc-500">Your role</dt>
            <dd>{role.toLowerCase()}</dd>
          </dl>
        </section>

        <section>
          <h2 className="text-lg font-semibold mb-3">Plan and usage</h2>
          <BillingPanel
            view={{
              planName: summary.plan.name,
              planStatus: workspace.planStatus,
              renewsAt: workspace.planRenewsAt?.toISOString() ?? null,
              hasSubscription: Boolean(workspace.stripeSubscriptionId && workspace.planStatus !== "canceled"),
              usage: (Object.keys(QUOTA_LABELS) as QuotaKind[]).map((kind) => ({
                label: QUOTA_LABELS[kind][0].toUpperCase() + QUOTA_LABELS[kind].slice(1),
                used: summary.used[kind],
                limit: summary.plan.limits[kind],
              })),
              seats: { used: members.length, limit: summary.plan.limits.seats },
              plans: Object.values(PLANS).map((plan) => ({ id: plan.id, name: plan.name, price: plan.priceMonthlyUsd, current: plan.id === summary.plan.id })),
              configured: billingConfigured(),
              canManage: hasRole(role, "ADMIN"),
              // Stripe confirms the payment by webhook; the plan updates a few seconds later.
              notice: billing === "success" ? "Thanks! Your plan will update as soon as Stripe confirms the payment." : null,
            }}
          />
        </section>

        <section id="chrome" className="scroll-mt-8">
          <h2 className="text-lg font-semibold mb-3">Chrome extension</h2>
          <ChromeConnections canAdmin={hasRole(role, "ADMIN")} />
        </section>

        <section>
          <h2 className="text-lg font-semibold">Members</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-zinc-500">
                <tr className="border-b border-zinc-800">
                  <th className="py-2 pr-4 font-medium">User</th>
                  <th className="py-2 pr-4 font-medium">Role</th>
                  <th className="py-2 font-medium">Joined</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <tr key={member.id} className="border-b border-zinc-900 text-zinc-300">
                    <td className="py-2 pr-4 font-mono text-xs">{member.clerkUserId}</td>
                    <td className="py-2 pr-4">{member.role.toLowerCase()}</td>
                    <td className="py-2"><LocalTime iso={member.createdAt} style="date" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!isOrgWorkspace ? (
            <p className="mt-3 text-sm text-zinc-500">
              {organizationsEnabled
                ? "Personal workspaces have one member. Create a team workspace from the switcher to invite teammates."
                : "Personal workspaces have one member. Team workspaces need Clerk Organizations enabled."}
            </p>
          ) : null}
        </section>

        {isOrgWorkspace && organizationsEnabled ? (
          <section>
            <h2 className="text-lg font-semibold mb-3">Invite and manage teammates</h2>
            <OrganizationProfile routing="hash" />
          </section>
        ) : null}

        {role === "OWNER" ? (
          <section>
            <h2 className="text-lg font-semibold mb-3">Your data</h2>
            <DataControls slug={workspace.slug} personal={!isOrgWorkspace} retentionDays={DELETION_RETENTION_DAYS} />
          </section>
        ) : null}
      </div>
    </div>
  );
}
