import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { Calculator, FileSearch, ListChecks, MailCheck, MousePointerClick, PenLine, ShieldCheck, UserCheck, Workflow } from "lucide-react";
import { PLANS } from "@/modules/billing/plans";
import { CHROME_STORE_URL, SITE } from "@/lib/site";
import { jsonLd, pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({ title: SITE.title, description: SITE.description, path: "/" });

const STEPS = [
  ["Say what you do again and again", "In your own words and your own language. No template to pick, nothing to draw."],
  ["Try it on something real", "Run it on your own photo, text or numbers. Wrong or missing? Say so in a sentence and it changes."],
  ["Use it where you work", "Open it on the website, or right-click in Chrome and put the answer into the page you are on."],
];

const EXAMPLES = [
  ["A shopkeeper", "takes a photo of the day’s notes, where + is earned and - is spent, and gets the profit or loss."],
  ["A student", "pastes a paragraph, picks a style and gets it rewritten with the same meaning."],
  ["A teacher", "pastes a chapter and gets ten questions with answers, from easy to hard."],
  ["A farmer", "takes a photo of the market receipt and sees weight, rate, deductions and what is left."],
];

const FEATURES = [
  {
    icon: MousePointerClick,
    title: "Inside Chrome",
    body: "Select text or right-click a picture on any page, choose your tool, and insert the answer where the cursor is. It never presses Send for you.",
  },
  {
    icon: Calculator,
    title: "Totals that are exact",
    body: "AI only reads the numbers. Adding, comparing and percentages are worked out in code, and you see the numbers next to the total.",
  },
  {
    icon: UserCheck,
    title: "A person decides",
    body: "Add an approval to any tool. It waits until someone has checked the result, and corrected it if needed.",
  },
  {
    icon: PenLine,
    title: "Change it in words",
    body: "“It missed the last number.” “Also show it in Hindi.” Try the change first; the version people use stays until you publish.",
  },
  {
    icon: Workflow,
    title: "Look inside when you want",
    body: "Every tool is a workflow you can open and edit step by step. Run it by API, on a schedule, or from an AI assistant over MCP.",
  },
  {
    icon: ShieldCheck,
    title: "For you or a team",
    body: "Workspaces with roles, an activity log and private file storage. Nobody sees another workspace.",
  },
];

const MODULES = [
  {
    icon: ListChecks,
    title: "Invoice checks",
    body: "Upload invoices as PDF or photo. Totals that don’t add up, duplicates and prices above the purchase order are flagged with the exact difference. Approve, then export to CSV.",
  },
  {
    icon: MailCheck,
    title: "Lead follow-up",
    body: "Collect leads from a form, a webhook or by hand. They are scored against your ideal customer, and follow-ups are drafted for you to approve and send from your own mailbox.",
  },
];

const software = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: SITE.name,
  description: SITE.description,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web, Chrome",
  ...(process.env.APP_URL ? { url: process.env.APP_URL } : {}),
  featureList: ["AI tools from a plain description", "Chrome side panel and right-click menu", "Exact calculations", "Human approval steps", "Invoice checks", "Lead follow-up"],
  offers: Object.values(PLANS).map((plan) => ({ "@type": "Offer", name: plan.name, price: String(plan.priceMonthlyUsd), priceCurrency: "USD" })),
};

// What a tool looks like in the side panel. The numbers are the example of the first step.
function PanelPreview() {
  return (
    <figure className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-5 text-sm shadow-2xl shadow-purple-950/40">
      <figcaption className="text-xs text-zinc-400">Example: a tool made from one sentence</figcaption>
      <p className="mt-3 font-semibold text-white">Profit from my notes</p>
      <div aria-hidden="true" className="mt-3 rotate-[-1deg] rounded-lg bg-amber-50 px-5 py-4 font-serif text-2xl leading-relaxed text-zinc-800">
        <span className="block">+ 40</span>
        <span className="block">- 60</span>
      </div>
      <dl className="mt-4 divide-y divide-zinc-800">
        <div className="flex justify-between py-2"><dt className="text-zinc-400">Numbers read</dt><dd className="tabular-nums text-zinc-200">+40, -60</dd></div>
        <div className="flex justify-between py-2"><dt className="text-zinc-400">Total</dt><dd className="font-semibold tabular-nums text-white">-20</dd></div>
      </dl>
    </figure>
  );
}

export default async function LandingPage() {
  const { userId } = await auth();
  if (userId) redirect("/w");

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(software) }} />

      <section className="mx-auto grid max-w-6xl items-center gap-12 px-6 pt-16 pb-16 lg:grid-cols-[minmax(0,1fr)_24rem] lg:pt-20">
        <div>
          <h1 className="max-w-3xl text-4xl sm:text-5xl font-bold tracking-tight text-white">{SITE.tagline}</h1>
          <p className="mt-5 max-w-2xl text-lg text-zinc-400">
            Say in plain words what you have and what you want back. {SITE.name} builds a small AI tool for it. Try it, correct it,
            and use it on the website or on any page in Chrome.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/sign-up" className="rounded-md bg-white px-5 py-2.5 font-semibold text-black hover:bg-zinc-200">Start free</Link>
            {CHROME_STORE_URL ? (
              <a href={CHROME_STORE_URL} className="rounded-md border border-zinc-700 px-5 py-2.5 text-zinc-200 hover:bg-zinc-900">Add to Chrome</a>
            ) : (
              <Link href="/docs#chrome" className="rounded-md border border-zinc-700 px-5 py-2.5 text-zinc-200 hover:bg-zinc-900">How it works in Chrome</Link>
            )}
          </div>
          <p className="mt-3 text-xs text-zinc-400">Free plan: {PLANS.free.limits.aiCalls} AI actions a month. No card needed.</p>
        </div>
        <PanelPreview />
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
        <div className="mx-auto max-w-6xl px-6 py-16">
          <h2 className="text-2xl font-bold text-white">What people could build</h2>
          <ul className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-5 text-zinc-300">
            {EXAMPLES.map(([who, what]) => (
              <li key={who}><strong className="font-semibold text-white">{who}</strong> {what}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 pb-16 grid grid-cols-1 md:grid-cols-3 gap-4">
        <h2 className="sr-only">What it can do</h2>
        {FEATURES.map(({ icon: Icon, title, body }) => (
          <div key={title} className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
            <Icon aria-hidden="true" className="w-5 h-5 text-purple-400" />
            <h3 className="mt-3 font-semibold text-white">{title}</h3>
            <p className="mt-2 text-sm text-zinc-400">{body}</p>
          </div>
        ))}
      </section>

      <section className="border-t border-zinc-800/60">
        <div className="mx-auto max-w-6xl px-6 py-16">
          <h2 className="flex items-center gap-2 text-2xl font-bold text-white"><FileSearch aria-hidden="true" className="h-6 w-6 text-purple-400" />Two modules are ready to use</h2>
          <p className="mt-2 text-sm text-zinc-400">Part of every plan, in the same workspace as your own tools.</p>
          <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-10">
            {MODULES.map(({ icon: Icon, title, body }) => (
              <div key={title}>
                <h3 className="flex items-center gap-2 font-semibold text-white"><Icon aria-hidden="true" className="h-4 w-4 text-purple-400" />{title}</h3>
                <p className="mt-2 text-sm text-zinc-400">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-t border-zinc-800/60">
        <div className="mx-auto max-w-6xl px-6 py-16 flex flex-wrap items-center gap-6">
          <div className="max-w-xl">
            <h2 className="text-2xl font-bold text-white">Your data stays yours</h2>
            <p className="mt-2 text-sm text-zinc-400">
              Files are only shown to members of your workspace. The Chrome extension reads a page only when you ask it to, and only the
              text or picture you chose. We don’t sell your data or train AI models with it. <Link href="/privacy" className="underline hover:text-white">Privacy policy</Link>
            </p>
          </div>
          <Link href="/sign-up" className="ml-auto rounded-md bg-white px-5 py-2.5 font-semibold text-black hover:bg-zinc-200">Build your first tool</Link>
        </div>
      </section>
    </>
  );
}
