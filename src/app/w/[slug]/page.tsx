import Link from "next/link";
import { db } from "@/lib/db";
import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { PageHeader } from "@/components/workspace/ComingSoon";

export const dynamic = "force-dynamic";

export default async function WorkspaceOverviewPage() {
  const { ctx, problem } = await pageAccess();
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace, role } = ctx;

  const [workflowCount, memberCount] = await Promise.all([
    db.workflow.count({ where: { workspaceId: workspace.id } }),
    db.member.count({ where: { workspaceId: workspace.id } }),
  ]);

  const base = `/w/${workspace.slug}`;
  const modules = [
    { title: "Invoice & Purchase", href: `${base}/invoices`, body: "Upload invoices, review extracted fields, catch duplicates and PO mismatches.", status: "Available" },
    { title: "Lead Follow-up", href: `${base}/leads`, body: "Capture and qualify leads, approve follow-up drafts, get reminders.", status: "Available" },
    { title: "Workflows", href: `${base}/workflows`, body: `${workflowCount} workflow${workflowCount === 1 ? "" : "s"} in this workspace.`, status: "Available" },
  ];

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <PageHeader
        title={workspace.name}
        description={`${memberCount} member${memberCount === 1 ? "" : "s"} · ${workspace.plan} plan · you are ${role.toLowerCase()}`}
      />
      <div className="px-4 sm:px-8 py-10 grid grid-cols-1 md:grid-cols-3 gap-4 max-w-6xl">
        {modules.map((module) => (
          <Link
            key={module.title}
            href={module.href}
            className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 hover:border-zinc-700 transition-colors"
          >
            <div className="text-xs font-semibold uppercase tracking-widest text-purple-400">{module.status}</div>
            <div className="mt-2 text-lg font-semibold">{module.title}</div>
            <p className="mt-1 text-sm text-zinc-400">{module.body}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
