"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download } from "lucide-react";
import { createInvoiceExportAction } from "@/actions/invoices";
import { attempt } from "@/lib/requests";

export function ExportButton({ slug, approvedCount }: { slug: string; approvedCount: number }) {
  const router = useRouter();
  const [format, setFormat] = useState<"SUMMARY" | "LINES">("SUMMARY");
  const [result, setResult] = useState<{ id: string; invoiceCount: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const create = () => {
    setError(null);
    setResult(null);
    // One key per click, so a double submit or retry can't create two exports.
    const idempotencyKey = crypto.randomUUID();
    startTransition(async () => {
      const outcome = await attempt(() => createInvoiceExportAction({ format, idempotencyKey }));
      if (outcome.ok && outcome.data) {
        setResult(outcome.data);
        router.refresh();
      } else if (!outcome.ok) {
        setError(outcome.error);
      }
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <select
        value={format}
        onChange={(event) => setFormat(event.target.value as "SUMMARY" | "LINES")}
        className="rounded-md bg-zinc-900 border border-zinc-800 px-2 py-1.5 text-sm text-white"
        aria-label="Export format"
      >
        <option value="SUMMARY">One row per invoice</option>
        <option value="LINES">One row per line item</option>
      </select>
      <button
        type="button"
        onClick={create}
        disabled={pending || approvedCount === 0}
        className="inline-flex items-center gap-2 rounded-md bg-white px-3 py-1.5 font-semibold text-black hover:bg-zinc-200 disabled:opacity-50"
      >
        <Download className="w-4 h-4" />
        {pending ? "Exporting…" : `Export ${approvedCount} approved`}
      </button>
      <a href={`/w/${slug}/invoices/exports`} className="text-zinc-400 hover:text-white underline">Export history</a>
      {result ? (
        <a href={`/api/invoices/exports/${result.id}`} className="text-emerald-400 underline">
          Download CSV ({result.invoiceCount} invoice{result.invoiceCount === 1 ? "" : "s"})
        </a>
      ) : null}
      {error ? <span className="text-red-400">{error}</span> : null}
    </div>
  );
}
