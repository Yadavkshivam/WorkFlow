"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { createPurchaseOrderAction, importPurchaseOrdersAction, setPurchaseOrderStatusAction } from "@/actions/purchaseOrders";
import { attempt } from "@/lib/requests";

const inputClass = "w-full rounded-md bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-sm text-white placeholder:text-zinc-600";
const buttonClass = "rounded-md bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-zinc-200 disabled:opacity-60";

type Line = { description: string; quantity: string; unitPrice: string };

export function NewPurchaseOrderForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [header, setHeader] = useState({ poNumber: "", vendorName: "", currency: "INR", orderDate: "" });
  const [lines, setLines] = useState<Line[]>([{ description: "", quantity: "", unitPrice: "" }]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!open) {
    return (
      <button type="button" className={buttonClass} onClick={() => setOpen(true)}>
        New purchase order
      </button>
    );
  }

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const result = await attempt(() => createPurchaseOrderAction({ ...header, orderDate: header.orderDate || null, lines }));
      if (result.ok) {
        setOpen(false);
        setHeader({ poNumber: "", vendorName: "", currency: header.currency, orderDate: "" });
        setLines([{ description: "", quantity: "", unitPrice: "" }]);
        router.refresh();
      } else {
        setError(result.error);
      }
    });
  };

  return (
    <div className="rounded-2xl border border-zinc-800 p-5 space-y-4">
      <h2 className="text-sm font-semibold">New purchase order</h2>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <input className={inputClass} placeholder="PO number" value={header.poNumber} onChange={(e) => setHeader({ ...header, poNumber: e.target.value })} />
        <input className={inputClass} placeholder="Vendor" value={header.vendorName} onChange={(e) => setHeader({ ...header, vendorName: e.target.value })} />
        <input className={inputClass} placeholder="Currency (INR)" value={header.currency} onChange={(e) => setHeader({ ...header, currency: e.target.value })} />
        <input className={inputClass} placeholder="Order date YYYY-MM-DD" value={header.orderDate} onChange={(e) => setHeader({ ...header, orderDate: e.target.value })} />
      </div>
      <div className="space-y-2">
        {lines.map((line, index) => (
          <div key={index} className="grid grid-cols-[1fr_100px_120px_24px] gap-2 items-center">
            <input className={inputClass} placeholder="Description" value={line.description} onChange={(e) => setLines(lines.map((l, i) => (i === index ? { ...l, description: e.target.value } : l)))} />
            <input className={`${inputClass} font-mono`} placeholder="Qty" value={line.quantity} onChange={(e) => setLines(lines.map((l, i) => (i === index ? { ...l, quantity: e.target.value } : l)))} />
            <input className={`${inputClass} font-mono`} placeholder="Unit price" value={line.unitPrice} onChange={(e) => setLines(lines.map((l, i) => (i === index ? { ...l, unitPrice: e.target.value } : l)))} />
            <button type="button" aria-label={`Remove line ${index + 1}`} className="text-zinc-500 hover:text-red-400" onClick={() => setLines(lines.filter((_, i) => i !== index))}>
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ))}
        <button type="button" className="inline-flex items-center gap-1 text-xs text-zinc-300 hover:text-white" onClick={() => setLines([...lines, { description: "", quantity: "", unitPrice: "" }])}>
          <Plus className="w-3.5 h-3.5" /> Add line
        </button>
      </div>
      <div className="flex items-center gap-3">
        <button type="button" className={buttonClass} disabled={pending} onClick={submit}>{pending ? "Saving…" : "Create"}</button>
        <button type="button" className="text-sm text-zinc-400 hover:text-white" onClick={() => setOpen(false)}>Cancel</button>
        {error ? <span className="text-sm text-red-400">{error}</span> : null}
      </div>
    </div>
  );
}

export function ImportPurchaseOrdersCsv() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<{ created: number; errors: { line: number; message: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const onFile = (file: File) => {
    setResult(null);
    setError(null);
    startTransition(async () => {
      const outcome = await attempt(async () => importPurchaseOrdersAction(await file.text()));
      if (inputRef.current) inputRef.current.value = "";
      if (outcome.ok) {
        setResult(outcome.data ?? { created: 0, errors: [] });
        router.refresh();
      } else {
        setError(outcome.error);
      }
    });
  };

  return (
    <div className="text-sm">
      <label className="inline-flex items-center gap-2 rounded-md border border-zinc-700 px-4 py-2 text-zinc-200 hover:bg-zinc-800 cursor-pointer">
        {pending ? "Importing…" : "Import CSV"}
        <input ref={inputRef} type="file" accept=".csv,text/csv" className="hidden" disabled={pending} onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      </label>
      {error ? <p className="mt-2 text-red-400">{error}</p> : null}
      {result ? (
        <div className="mt-2">
          <p className={result.errors.length ? "text-amber-300" : "text-emerald-400"}>
            Imported {result.created} purchase order{result.created === 1 ? "" : "s"}
            {result.errors.length ? `; ${result.errors.length} problem${result.errors.length === 1 ? "" : "s"}:` : "."}
          </p>
          {result.errors.length ? (
            <ul className="mt-1 space-y-0.5 text-xs text-red-300">
              {result.errors.slice(0, 50).map((rowError, index) => (
                <li key={index}>Line {rowError.line}: {rowError.message}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function PurchaseOrderStatusButton({ purchaseOrderId, status }: { purchaseOrderId: string; status: "OPEN" | "CLOSED" }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const next = status === "OPEN" ? "CLOSED" : "OPEN";

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        className="rounded-md border border-zinc-700 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
        onClick={() =>
          startTransition(async () => {
            const result = await attempt(() => setPurchaseOrderStatusAction(purchaseOrderId, next));
            if (result.ok) router.refresh();
            else setError(result.error);
          })
        }
      >
        {next === "CLOSED" ? "Close PO" : "Reopen PO"}
      </button>
      {error ? <span className="text-xs text-red-400">{error}</span> : null}
    </span>
  );
}
