"use client";

import { useState, useTransition } from "react";
import { openBillingPortalAction, startCheckoutAction } from "@/actions/billing";
import { attempt } from "@/lib/requests";

type Usage = { label: string; used: number; limit: number };

export type BillingView = {
  planName: string;
  planStatus: string | null;
  renewsAt: string | null;
  hasSubscription: boolean;
  usage: Usage[];
  seats: { used: number; limit: number };
  plans: { id: string; name: string; price: number; current: boolean }[];
  configured: boolean;
  canManage: boolean;
  notice: string | null;
};

function Bar({ used, limit }: { used: number; limit: number }) {
  const pct = Math.min(100, Math.round((used / Math.max(1, limit)) * 100));
  const tone = pct >= 100 ? "bg-red-500" : pct >= 80 ? "bg-amber-400" : "bg-emerald-500";
  return (
    <div className="h-1.5 w-full rounded bg-zinc-800" role="progressbar" aria-valuenow={used} aria-valuemax={limit}>
      <div className={`h-1.5 rounded ${tone}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function BillingPanel({ view }: { view: BillingView }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const go = (action: () => Promise<{ ok: boolean; error?: string; data?: { url: string } }>) =>
    startTransition(async () => {
      setError(null);
      const result = await attempt(action);
      if (result.ok && result.data?.url) window.location.assign(result.data.url);
      else setError(result.error ?? "Something went wrong.");
    });

  return (
    <div className="space-y-5">
      {view.notice ? <p className="text-sm text-emerald-400">{view.notice}</p> : null}
      <div className="text-sm">
        <span className="font-semibold">{view.planName} plan</span>
        {view.planStatus ? <span className="text-zinc-400"> · {view.planStatus.replace("_", " ")}</span> : null}
        {view.renewsAt ? <span className="text-zinc-400"> · renews {view.renewsAt.slice(0, 10)}</span> : null}
        {view.planStatus === "past_due" ? <p className="text-amber-300 mt-1">Your last payment failed. Update your card in Manage billing to keep paid limits.</p> : null}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-2xl">
        {view.usage.map((item) => (
          <div key={item.label} className="space-y-1">
            <div className="flex justify-between text-xs text-zinc-400">
              <span>{item.label} this month</span>
              <span className={item.used >= item.limit ? "text-red-300" : ""}>{item.used} / {item.limit}</span>
            </div>
            <Bar used={item.used} limit={item.limit} />
          </div>
        ))}
        <div className="space-y-1">
          <div className="flex justify-between text-xs text-zinc-400">
            <span>Members</span>
            <span className={view.seats.used > view.seats.limit ? "text-red-300" : ""}>{view.seats.used} / {view.seats.limit}</span>
          </div>
          <Bar used={view.seats.used} limit={view.seats.limit} />
        </div>
      </div>

      {!view.configured ? (
        <p className="text-xs text-zinc-500">Paid plans are not available yet (billing isn’t configured on this server).</p>
      ) : !view.canManage ? (
        <p className="text-xs text-zinc-500">Only an Owner or Admin can change the plan.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {view.hasSubscription ? (
            <button type="button" disabled={pending} onClick={() => go(openBillingPortalAction)} className="rounded-md bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-zinc-200 disabled:opacity-50">
              Manage billing
            </button>
          ) : (
            view.plans
              .filter((plan) => plan.price > 0)
              .map((plan) => (
                <button key={plan.id} type="button" disabled={pending} onClick={() => go(() => startCheckoutAction(plan.id))} className="rounded-md bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-zinc-200 disabled:opacity-50">
                  Upgrade to {plan.name} · ${plan.price}/mo
                </button>
              ))
          )}
        </div>
      )}
      {error ? <p className="text-sm text-red-400">{error}</p> : null}
    </div>
  );
}
