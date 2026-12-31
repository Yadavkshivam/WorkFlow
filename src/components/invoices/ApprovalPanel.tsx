"use client";

import { LocalTime } from "@/components/LocalTime";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { approveInvoiceAction, rejectInvoiceAction, reopenInvoiceAction } from "@/actions/invoices";
import { attempt } from "@/lib/requests";

const primary = "rounded-md bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-zinc-200 disabled:opacity-50";
const secondary = "rounded-md border border-zinc-700 px-4 py-2 text-sm text-zinc-200 hover:bg-zinc-800 disabled:opacity-50";
const textarea = "w-full rounded-md bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-sm text-white placeholder:text-zinc-600";

export type ApprovalState = {
  status: string;
  version: number;
  errors: number;
  approvedAt: string | null;
  approvedBy: string | null;
  approvalOverride: boolean;
  approvalNote: string | null;
  rejectedAt: string | null;
  rejectedBy: string | null;
  rejectionReason: string | null;
  exportedAt: string | null;
};

export function ApprovalPanel({ invoiceId, state, canOperate, isAdmin }: { invoiceId: string; state: ApprovalState; canOperate: boolean; isAdmin: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "override" | "reject">("idle");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = (action: () => Promise<{ ok: boolean; error?: string }>) => {
    setError(null);
    startTransition(async () => {
      const result = await attempt(action);
      if (result.ok) {
        setMode("idle");
        setText("");
        router.refresh();
      } else {
        setError(result.error ?? "Something went wrong.");
      }
    });
  };

  if (state.status === "APPROVED" || state.status === "EXPORTED") {
    return (
      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-sm space-y-1">
        <p className="text-emerald-300 font-semibold">
          Approved{state.approvalOverride ? " with override" : ""} by {state.approvedBy} on <LocalTime iso={state.approvedAt} style="date" />
        </p>
        {state.approvalNote ? <p className="text-zinc-300">Note: {state.approvalNote}</p> : null}
        {state.exportedAt ? <p className="text-zinc-400">Exported on <LocalTime iso={state.exportedAt} style="date" />.</p> : null}
        {isAdmin && state.status === "APPROVED" ? (
          <button type="button" className={`${secondary} mt-2`} disabled={pending} onClick={() => run(() => reopenInvoiceAction(invoiceId, state.version))}>
            Reopen for review
          </button>
        ) : null}
        {error ? <p className="text-red-400">{error}</p> : null}
      </div>
    );
  }

  if (state.status === "REJECTED") {
    return (
      <div className="rounded-xl border border-zinc-700 p-4 text-sm space-y-1">
        <p className="text-zinc-200 font-semibold">
          Rejected by {state.rejectedBy} on <LocalTime iso={state.rejectedAt} style="date" />
        </p>
        <p className="text-zinc-400">Reason: {state.rejectionReason}</p>
        {isAdmin ? (
          <button type="button" className={`${secondary} mt-2`} disabled={pending} onClick={() => run(() => reopenInvoiceAction(invoiceId, state.version))}>
            Reopen for review
          </button>
        ) : null}
        {error ? <p className="text-red-400">{error}</p> : null}
      </div>
    );
  }

  if (!canOperate || (state.status !== "NEEDS_REVIEW" && state.status !== "FAILED")) return null;

  const blocked = state.errors > 0;

  return (
    <div className="rounded-xl border border-zinc-800 p-4 space-y-3">
      <h2 className="text-sm font-semibold">Decision</h2>
      {blocked && state.status === "NEEDS_REVIEW" ? (
        <p className="text-sm text-amber-300">
          {state.errors} open error{state.errors === 1 ? "" : "s"} must be fixed before approval
          {isAdmin ? ", or approve with an override note." : ". An Admin can approve with an override note."}
        </p>
      ) : null}

      {mode === "idle" ? (
        <div className="flex flex-wrap gap-2">
          {state.status === "NEEDS_REVIEW" && !blocked ? (
            <button type="button" className={primary} disabled={pending} onClick={() => run(() => approveInvoiceAction(invoiceId, { version: state.version }))}>
              {pending ? "Approving…" : "Approve"}
            </button>
          ) : null}
          {state.status === "NEEDS_REVIEW" && blocked && isAdmin ? (
            <button type="button" className={secondary} disabled={pending} onClick={() => setMode("override")}>Approve with override…</button>
          ) : null}
          <button type="button" className={secondary} disabled={pending} onClick={() => setMode("reject")}>Reject…</button>
        </div>
      ) : (
        <div className="space-y-2">
          <textarea
            className={textarea}
            rows={3}
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-label={mode === "override" ? "Override note" : "Rejection reason"}
            placeholder={mode === "override" ? "Why approve despite the errors? (recorded in the audit log)" : "Why is this invoice rejected?"}
          />
          <div className="flex gap-2">
            <button
              type="button"
              className={primary}
              disabled={pending || text.trim().length < 3}
              onClick={() =>
                run(() =>
                  mode === "override"
                    ? approveInvoiceAction(invoiceId, { version: state.version, override: true, note: text })
                    : rejectInvoiceAction(invoiceId, { version: state.version, reason: text })
                )
              }
            >
              {mode === "override" ? "Approve with override" : "Reject invoice"}
            </button>
            <button type="button" className="text-sm text-zinc-400 hover:text-white disabled:opacity-50" disabled={pending} onClick={() => setMode("idle")}>Cancel</button>
          </div>
        </div>
      )}
      {error ? <p className="text-sm text-red-400">{error}</p> : null}
    </div>
  );
}
