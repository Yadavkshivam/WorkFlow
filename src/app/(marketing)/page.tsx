import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { CheckCircle2, FileSearch, ListChecks, MailCheck, ShieldCheck, Users } from "lucide-react";
import { SITE } from "@/lib/site";

const FEATURES = [
  {
    icon: FileSearch,
    title: "Invoices read for you",
    body: "Drop PDFs or photos. Vendor, dates, totals and line items are extracted, with low-confidence fields highlighted for a quick check.",
  },
  {
    icon: ListChecks,
    title: "Mistakes caught before you pay",
    body: "Totals that don’t add up, duplicate invoices and prices or quantities above the purchase order are flagged with the exact difference.",
  },
  {
    icon: CheckCircle2,
    title: "Approve, then export",
    body: "One approvals inbox. Errors block approval unless an admin signs off with a note. Export approved invoices to CSV for your accounting tool.",
  },
  {
    icon: Users,
    title: "Every lead captured",
    body: "Leads from your website form, any app via signed webhook, or entered by hand — de-duplicated and scored against your ideal customer.",
  },
  {
    icon: MailCheck,
    title: "Follow-ups that sound like you",
    body: "Personal follow-up drafts in your tone. Nothing is sent until you approve it, and reminders make sure no lead goes cold.",
  },
  {
    icon: ShieldCheck,
    title: "Built for teams and audits",
    body: "Workspaces with roles, a full activity log, private file storage and strict separation between workspaces.",
  },
];

const STEPS = [
  ["Upload or capture", "Invoices from your inbox or scanner; leads from your site, CRM or a quick form."],
  ["Review what matters", "The AI fills the fields; deterministic checks flag what needs a human."],
  ["Approve and act", "Export approved invoices. Send approved follow-ups from your own mailbox."],
];

export default async function LandingPage() {
  const { userId } = await auth();
  if (userId) redirect("/w");

  return (
    <>
      <section className="mx-auto max-w-6xl px-6 pt-20 pb-16">
        <p className="text-xs font-semibold uppercase tracking-widest text-purple-400">For small finance and sales teams</p>
        <h1 className="mt-4 max-w-3xl text-4xl sm:text-5xl font-bold tracking-tight text-white">{SITE.tagline}</h1>
        <p className="mt-5 max-w-2xl text-lg text-zinc-400">
          {SITE.name} turns invoice PDFs into checked, approved, exportable records — and turns inbound leads into qualified,
          followed-up opportunities. AI does the typing; you make the decisions.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/sign-up" className="rounded-md bg-white px-5 py-2.5 font-semibold text-black hover:bg-zinc-200">Start free</Link>
          <Link href="/pricing" className="rounded-md border border-zinc-700 px-5 py-2.5 text-zinc-200 hover:bg-zinc-900">See pricing</Link>
        </div>
        <p className="mt-3 text-xs text-zinc-500">Free plan: 25 invoices and 50 leads a month. No card needed.</p>
      </section>

      <section className="mx-auto max-w-6xl px-6 pb-16 grid grid-cols-1 md:grid-cols-3 gap-4">
        {FEATURES.map(({ icon: Icon, title, body }) => (
          <div key={title} className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
            <Icon className="w-5 h-5 text-purple-400" />
            <h2 className="mt-3 font-semibold text-white">{title}</h2>
            <p className="mt-2 text-sm text-zinc-400">{body}</p>
          </div>
        ))}
      </section>

      <section className="border-t border-zinc-800/60">
        <div className="mx-auto max-w-6xl px-6 py-16">
          <h2 className="text-2xl font-bold text-white">How it works</h2>
          <ol className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
            {STEPS.map(([title, body], index) => (
              <li key={title}>
                <span className="text-sm font-mono text-purple-400">0{index + 1}</span>
                <h3 className="mt-1 font-semibold text-white">{title}</h3>
                <p className="mt-1 text-sm text-zinc-400">{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="border-t border-zinc-800/60">
        <div className="mx-auto max-w-6xl px-6 py-16 flex flex-wrap items-center gap-6">
          <div className="max-w-xl">
            <h2 className="text-2xl font-bold text-white">Your data stays yours</h2>
            <p className="mt-2 text-sm text-zinc-400">
              Files live in private storage and are only shown to members of your workspace. AI providers process documents to
              extract fields and never receive instructions from your documents. Nothing is paid, posted or emailed without a person approving it.
            </p>
          </div>
          <Link href="/sign-up" className="ml-auto rounded-md bg-white px-5 py-2.5 font-semibold text-black hover:bg-zinc-200">Create a workspace</Link>
        </div>
      </section>
    </>
  );
}
