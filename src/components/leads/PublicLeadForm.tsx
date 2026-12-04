"use client";

import { useState } from "react";

const inputClass = "w-full rounded-md border border-zinc-300 px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900";

export function PublicLeadForm({ publicId }: { publicId: string }) {
  const [values, setValues] = useState({ name: "", email: "", company: "", phone: "", message: "", website: "" });
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setState("sending");
    setError(null);
    try {
      const res = await fetch(`/api/public/forms/${publicId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? "Something went wrong. Please try again.");
        setState("idle");
        return;
      }
      setState("done");
    } catch {
      setError("Could not send. Check your connection and try again.");
      setState("idle");
    }
  };

  if (state === "done") {
    return <p className="text-zinc-800">Thanks — we have your details and will be in touch soon.</p>;
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <input required maxLength={200} className={inputClass} placeholder="Your name *" value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} aria-label="Your name" />
      <input required type="email" maxLength={254} className={inputClass} placeholder="Email *" value={values.email} onChange={(e) => setValues({ ...values, email: e.target.value })} aria-label="Email" />
      <input maxLength={200} className={inputClass} placeholder="Company" value={values.company} onChange={(e) => setValues({ ...values, company: e.target.value })} aria-label="Company" />
      <input maxLength={50} className={inputClass} placeholder="Phone" value={values.phone} onChange={(e) => setValues({ ...values, phone: e.target.value })} aria-label="Phone" />
      <textarea maxLength={5000} rows={4} className={inputClass} placeholder="How can we help?" value={values.message} onChange={(e) => setValues({ ...values, message: e.target.value })} aria-label="Message" />
      {/* Honeypot: hidden from people, filled by bots. */}
      <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
        <label>
          Website
          <input tabIndex={-1} autoComplete="off" value={values.website} onChange={(e) => setValues({ ...values, website: e.target.value })} />
        </label>
      </div>
      <button type="submit" disabled={state === "sending"} className="w-full rounded-md bg-zinc-900 px-4 py-2 text-sm font-semibold text-white hover:bg-zinc-700 disabled:opacity-60">
        {state === "sending" ? "Sending…" : "Send"}
      </button>
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
    </form>
  );
}
