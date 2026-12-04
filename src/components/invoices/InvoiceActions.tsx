"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { reprocessInvoiceAction, resolveDuplicateAction } from "@/actions/invoices";

const buttonClass = "rounded-md border border-zinc-700 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-50";

export function DuplicateDecision({ flagId, resolution, canEdit }: { flagId: string; resolution: string; canEdit: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const decide = (next: "NOT_DUPLICATE" | "CONFIRMED" | "OPEN") =>
    startTransition(async () => {
      const result = await resolveDuplicateAction(flagId, next);
      if (result.ok) router.refresh();
      else setError(result.error);
    });

  if (!canEdit) return null;

  return (
    <span className="inline-flex items-center gap-2">
      {resolution === "OPEN" ? (
        <>
          <button type="button" disabled={pending} className={buttonClass} onClick={() => decide("NOT_DUPLICATE")}>Not a duplicate</button>
          <button type="button" disabled={pending} className={buttonClass} onClick={() => decide("CONFIRMED")}>Confirm duplicate</button>
        </>
      ) : (
        <button type="button" disabled={pending} className={buttonClass} onClick={() => decide("OPEN")}>Undo decision</button>
      )}
      {error ? <span className="text-xs text-red-400">{error}</span> : null}
    </span>
  );
}

export function ReprocessButton({ invoiceId }: { invoiceId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        className={buttonClass}
        onClick={() =>
          startTransition(async () => {
            const result = await reprocessInvoiceAction(invoiceId);
            if (result.ok) router.refresh();
            else setError(result.error);
          })
        }
      >
        {pending ? "Queuing…" : "Retry extraction"}
      </button>
      {error ? <span className="text-xs text-red-400">{error}</span> : null}
    </span>
  );
}
