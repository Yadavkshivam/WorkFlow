import Link from "next/link";
import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { PLANS } from "@/modules/billing/plans";

export const metadata: Metadata = pageMetadata({
  title: "Pricing",
  description: "Plans for building your own AI tools and using them in Chrome, with invoice checks and lead follow-up included. Start free, no card needed.",
  path: "/pricing",
});

export default function PricingPage() {
  return (
    <section className="mx-auto max-w-6xl px-6 py-16">
      <h1 className="text-4xl font-bold tracking-tight text-white">Simple monthly pricing</h1>
      <p className="mt-3 text-zinc-400">Your own tools, the Chrome extension, invoices and leads are part of every plan. Upgrade, downgrade or cancel any time from Settings → Billing.</p>

      <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-4">
        {Object.values(PLANS).map((plan) => (
          <div key={plan.id} className={`rounded-2xl border p-6 ${plan.id === "starter" ? "border-purple-500" : "border-zinc-800"} bg-zinc-900/60`}>
            <h2 className="text-lg font-semibold text-white">{plan.name}</h2>
            <p className="mt-1 text-sm text-zinc-400">{plan.blurb}</p>
            <p className="mt-5 text-3xl font-bold text-white">
              ${plan.priceMonthlyUsd}
              <span className="text-sm font-normal text-zinc-400"> / month</span>
            </p>
            <ul className="mt-5 space-y-1.5 text-sm text-zinc-300">
              <li>As many tools of your own as you like</li>
              <li>{plan.limits.aiCalls.toLocaleString("en-US")} AI actions a month</li>
              <li>Up to {plan.limits.seats} team members</li>
              <li>{plan.limits.invoices.toLocaleString("en-US")} invoices a month</li>
              <li>{plan.limits.leads.toLocaleString("en-US")} leads a month</li>
              <li>Chrome extension, approvals, API, audit log</li>
            </ul>
            <Link href="/sign-up" className="mt-6 block rounded-md bg-white px-4 py-2 text-center text-sm font-semibold text-black hover:bg-zinc-200">
              {plan.priceMonthlyUsd === 0 ? "Start free" : `Start with ${plan.name}`}
            </Link>
          </div>
        ))}
      </div>

      <div className="mt-10 max-w-3xl text-sm text-zinc-400 space-y-2">
        <p><strong className="text-zinc-200">What counts as an AI action?</strong> Building or changing a tool with the AI once, one AI step when a tool runs, reading one invoice, scoring one lead or writing one follow-up draft. Steps without AI, such as calculations, are not counted.</p>
        <p><strong className="text-zinc-200">What happens at the limit?</strong> AI steps, new uploads and new leads pause until next month or until you upgrade. Everything already in your workspace stays available.</p>
        <p><strong className="text-zinc-200">Prices</strong> are in US dollars and exclude applicable taxes.</p>
      </div>
    </section>
  );
}
