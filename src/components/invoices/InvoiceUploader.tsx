"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, UploadCloud } from "lucide-react";
import { NO_CONNECTION } from "@/lib/requests";

type Slot =
  | { name: string; ok: true; documentId: string; upload: { url: string; method: "PUT"; headers: Record<string, string> } }
  | { name: string; ok: false; error: string };

type RegisterResult =
  | { documentId: string; status: "queued"; invoiceId: string }
  | { documentId: string; status: "duplicate"; invoiceId: string | null; message: string }
  | { documentId: string; status: "rejected"; message: string };

type Outcome = { name: string; tone: "ok" | "warn" | "error"; message: string; invoiceId?: string | null };

const ACCEPT = "application/pdf,image/png,image/jpeg";

async function readError(res: Response) {
  try {
    const body = await res.json();
    return body.error ?? `Request failed (${res.status})`;
  } catch {
    return `Request failed (${res.status})`;
  }
}

export function InvoiceUploader({ slug }: { slug: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);

  async function upload(fileList: FileList | File[]) {
    // Dropped files bypass the picker's accept filter, so check types here too
    // (the server checks type and size again).
    const accepted = ACCEPT.split(",");
    const files = Array.from(fileList).filter((file) => accepted.includes(file.type)).slice(0, 20);
    if (files.length === 0) return;
    setBusy(true);
    setOutcomes([]);
    const results: Outcome[] = [];
    let connected = true;

    try {
      // 1. Reserve upload slots.
      const slotRes = await fetch("/api/invoices/uploads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files: files.map((f) => ({ name: f.name, size: f.size, type: f.type })) }),
      });
      if (!slotRes.ok) throw new Error(await readError(slotRes));
      const { slots } = (await slotRes.json()) as { slots: Slot[] };

      // 2. Send each file to its slot (presigned URL or local dev route).
      const uploaded: { documentId: string; name: string }[] = [];
      await Promise.all(
        slots.map(async (slot, index) => {
          if (!slot.ok) {
            results.push({ name: slot.name, tone: "error", message: slot.error });
            return;
          }
          const file = files[index];
          const put = await fetch(slot.upload.url, { method: "PUT", headers: slot.upload.headers, body: file });
          if (!put.ok) {
            results.push({ name: slot.name, tone: "error", message: `Upload failed (${put.status}).` });
            return;
          }
          uploaded.push({ documentId: slot.documentId, name: slot.name });
        })
      );

      // 3. Verify the files server-side and queue extraction.
      if (uploaded.length > 0) {
        const regRes = await fetch("/api/invoices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ documentIds: uploaded.map((u) => u.documentId) }),
        });
        if (!regRes.ok) throw new Error(await readError(regRes));
        const { results: registered } = (await regRes.json()) as { results: RegisterResult[] };
        for (const result of registered) {
          const name = uploaded.find((u) => u.documentId === result.documentId)?.name ?? "file";
          if (result.status === "queued") results.push({ name, tone: "ok", message: "Uploaded, extracting fields…", invoiceId: result.invoiceId });
          else if (result.status === "duplicate") results.push({ name, tone: "warn", message: result.message, invoiceId: result.invoiceId });
          else results.push({ name, tone: "error", message: result.message });
        }
      }
    } catch (error) {
      connected = !(error instanceof TypeError); // what fetch throws when nobody answers
      results.push({ name: "Upload", tone: "error", message: !connected ? NO_CONNECTION : error instanceof Error ? error.message : "Upload failed." });
    } finally {
      setOutcomes(results);
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
      // Without a connection this would leave the page, and the message with it.
      if (connected) router.refresh();
    }
  }

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        aria-label="Upload invoices"
        onClick={() => !busy && inputRef.current?.click()}
        onKeyDown={(event) => {
          if ((event.key === "Enter" || event.key === " ") && !busy) inputRef.current?.click();
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!busy) void upload(event.dataTransfer.files);
        }}
        className={`flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-6 py-8 text-center cursor-pointer transition-colors ${
          dragging ? "border-purple-500 bg-purple-500/10" : "border-zinc-700 hover:border-zinc-500"
        }`}
      >
        {busy ? <Loader2 className="w-6 h-6 animate-spin text-zinc-400" /> : <UploadCloud className="w-6 h-6 text-zinc-400" />}
        <p className="text-sm text-zinc-200">{busy ? "Uploading…" : "Drop invoice PDFs or photos here, or click to choose"}</p>
        <p className="text-xs text-zinc-500">PDF, PNG or JPEG · up to 10 MB and 10 pages each · 20 files at a time</p>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          multiple
          className="hidden"
          onChange={(event) => event.target.files && void upload(event.target.files)}
        />
      </div>

      {outcomes.length > 0 ? (
        <ul className="mt-3 space-y-1 text-sm">
          {outcomes.map((outcome, index) => (
            <li key={index} className={outcome.tone === "ok" ? "text-emerald-400" : outcome.tone === "warn" ? "text-amber-400" : "text-red-400"}>
              <span className="text-zinc-300">{outcome.name}:</span> {outcome.message}
              {outcome.invoiceId && outcome.tone === "warn" ? (
                <a className="ml-1 underline" href={`/w/${slug}/invoices/${outcome.invoiceId}`}>Open existing</a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
