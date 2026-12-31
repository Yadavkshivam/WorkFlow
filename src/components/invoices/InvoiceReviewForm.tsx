"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { saveInvoiceReviewAction } from "@/actions/invoices";
import { attempt } from "@/lib/requests";

export type ReviewLine = {
  description: string;
  quantity: string | null;
  unitPrice: string | null;
  taxRate: string | null;
  amount: string | null;
};

export type ReviewValues = {
  version: number;
  vendorName: string | null;
  invoiceNumber: string | null;
  poNumber: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  currency: string | null;
  subtotal: string | null;
  taxTotal: string | null;
  total: string | null;
  lines: ReviewLine[];
};

type FieldKey = Exclude<keyof ReviewValues, "version" | "lines">;

const FIELDS: { key: FieldKey; label: string; confidenceKey: string; placeholder?: string; mono?: boolean }[] = [
  { key: "vendorName", label: "Vendor", confidenceKey: "vendor_name" },
  { key: "invoiceNumber", label: "Invoice number", confidenceKey: "invoice_number", mono: true },
  { key: "poNumber", label: "PO number", confidenceKey: "po_number", mono: true },
  { key: "invoiceDate", label: "Invoice date", confidenceKey: "invoice_date", placeholder: "YYYY-MM-DD" },
  { key: "dueDate", label: "Due date", confidenceKey: "due_date", placeholder: "YYYY-MM-DD" },
  { key: "currency", label: "Currency", confidenceKey: "currency", placeholder: "INR" },
  { key: "subtotal", label: "Subtotal", confidenceKey: "subtotal", mono: true },
  { key: "taxTotal", label: "Tax", confidenceKey: "tax_total", mono: true },
  { key: "total", label: "Total", confidenceKey: "total", mono: true },
];

export const LOW_CONFIDENCE = 0.8;

const inputClass = "w-full rounded-md bg-zinc-900 border px-2.5 py-1.5 text-sm text-white placeholder:text-zinc-600";

export function InvoiceReviewForm({
  invoiceId,
  initial,
  confidence,
  errorFields,
  readOnly,
}: {
  invoiceId: string;
  initial: ReviewValues;
  confidence: Record<string, number>;
  errorFields: string[];
  readOnly: boolean;
}) {
  const router = useRouter();
  const [values, setValues] = useState<ReviewValues>(initial);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const setField = (key: FieldKey, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const setLine = (index: number, key: keyof ReviewLine, value: string) =>
    setValues((current) => ({
      ...current,
      lines: current.lines.map((line, i) => (i === index ? { ...line, [key]: value } : line)),
    }));

  const save = () => {
    setMessage(null);
    startTransition(async () => {
      const result = await attempt(() => saveInvoiceReviewAction(invoiceId, values));
      if (result.ok) {
        setValues((current) => ({ ...current, version: current.version + 1 }));
        setMessage({ tone: "ok", text: "Saved. Checks re-ran." });
        router.refresh();
      } else {
        setMessage({ tone: "error", text: result.error });
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3">
        {FIELDS.map((field) => {
          const score = confidence[field.confidenceKey];
          const low = score !== undefined && score < LOW_CONFIDENCE;
          const hasError = errorFields.includes(field.key);
          return (
            <label key={field.key} className={field.key === "vendorName" ? "col-span-2 block" : "block"}>
              <span className="flex items-center justify-between text-xs text-zinc-400 mb-1">
                {field.label}
                {low ? (
                  <span className="text-amber-300" title={`AI confidence ${Math.round(score * 100)}%`}>
                    check · {Math.round(score * 100)}%
                  </span>
                ) : null}
              </span>
              <input
                value={values[field.key] ?? ""}
                onChange={(event) => setField(field.key, event.target.value)}
                placeholder={field.placeholder}
                disabled={readOnly}
                aria-invalid={hasError}
                className={`${inputClass} ${field.mono ? "font-mono" : ""} ${
                  hasError ? "border-red-500" : low ? "border-amber-500/70 bg-amber-500/5" : "border-zinc-800"
                }`}
              />
            </label>
          );
        })}
      </div>

      <div>
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-semibold">Line items</h3>
          {!readOnly ? (
            <button
              type="button"
              onClick={() => setValues((current) => ({ ...current, lines: [...current.lines, { description: "", quantity: null, unitPrice: null, taxRate: null, amount: null }] }))}
              className="inline-flex items-center gap-1 text-xs text-zinc-300 hover:text-white"
            >
              <Plus className="w-3.5 h-3.5" /> Add line
            </button>
          ) : null}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-zinc-500">
              <tr>
                <th className="pb-1 pr-2 font-medium w-6">#</th>
                <th className="pb-1 pr-2 font-medium">Description</th>
                <th className="pb-1 pr-2 font-medium w-20">Qty</th>
                <th className="pb-1 pr-2 font-medium w-24">Unit price</th>
                <th className="pb-1 pr-2 font-medium w-16">Tax %</th>
                <th className="pb-1 pr-2 font-medium w-24">Amount</th>
                <th className="w-6" />
              </tr>
            </thead>
            <tbody>
              {values.lines.map((line, index) => (
                <tr key={index}>
                  <td className="py-1 pr-2 text-zinc-500">{index + 1}</td>
                  <td className="py-1 pr-2">
                    <input value={line.description} disabled={readOnly} onChange={(e) => setLine(index, "description", e.target.value)} className={`${inputClass} min-w-40 border-zinc-800 text-xs`} />
                  </td>
                  {(["quantity", "unitPrice", "taxRate", "amount"] as const).map((key) => (
                    <td key={key} className="py-1 pr-2">
                      <input value={line[key] ?? ""} disabled={readOnly} onChange={(e) => setLine(index, key, e.target.value)} className={`${inputClass} min-w-20 border-zinc-800 font-mono text-xs`} />
                    </td>
                  ))}
                  <td className="py-1">
                    {!readOnly ? (
                      <button
                        type="button"
                        aria-label={`Remove line ${index + 1}`}
                        onClick={() => setValues((current) => ({ ...current, lines: current.lines.filter((_, i) => i !== index) }))}
                        className="text-zinc-500 hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {values.lines.length === 0 ? <p className="text-xs text-zinc-500 mt-2">No line items.</p> : null}
      </div>

      {!readOnly ? (
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={save}
            disabled={pending}
            className="inline-flex items-center gap-2 rounded-md bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-zinc-200 disabled:opacity-60"
          >
            {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            Save and re-check
          </button>
          {message ? <span className={`text-sm ${message.tone === "ok" ? "text-emerald-400" : "text-red-400"}`}>{message.text}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
