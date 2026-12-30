"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { approveInvoiceAction } from "@/actions/invoices";
import { attempt } from "@/lib/requests";

// One-click approval from the inbox for invoices with no open errors.
export function QuickApprove({ invoiceId, version }: { invoiceId: string; version: number }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        className="rounded-md bg-white px-3 py-1 text-xs font-semibold text-black hover:bg-zinc-200 disabled:opacity-50"
        onClick={() =>
          startTransition(async () => {
            const result = await attempt(() => approveInvoiceAction(invoiceId, { version }));
            if (result.ok) router.refresh();
            else setError(result.error);
          })
        }
      >
        {pending ? "Approving…" : "Approve"}
      </button>
      {error ? <span className="text-xs text-red-400">{error}</span> : null}
    </span>
  );
}
