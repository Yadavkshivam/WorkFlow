"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createLeadSourceAction, rotateWebhookSecretAction, setLeadSourceActiveAction, updateLeadSettingsAction } from "@/actions/leads";
import { attempt } from "@/lib/requests";

const inputClass = "w-full rounded-md bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-sm text-white placeholder:text-zinc-600 disabled:opacity-70";
const primary = "rounded-md bg-white px-3 py-1.5 text-sm font-semibold text-black hover:bg-zinc-200 disabled:opacity-50";
const secondary = "rounded-md border border-zinc-700 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-50";

export function QualificationSettingsForm({ initial, canEdit }: { initial: { icpText: string | null; toneText: string | null }; canEdit: boolean }) {
  const router = useRouter();
  const [icpText, setIcp] = useState(initial.icpText ?? "");
  const [toneText, setTone] = useState(initial.toneText ?? "");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="space-y-3">
      <label className="block">
        <span className="block text-xs text-zinc-400 mb-1">Ideal customer profile — used to score leads</span>
        <textarea className={inputClass} rows={4} disabled={!canEdit} value={icpText} onChange={(e) => setIcp(e.target.value)} placeholder="e.g. B2B companies in India with 10–200 staff that need bookkeeping or AP automation; budget over ₹20k/month." />
      </label>
      <label className="block">
        <span className="block text-xs text-zinc-400 mb-1">Follow-up tone — used when drafting emails</span>
        <textarea className={inputClass} rows={2} disabled={!canEdit} value={toneText} onChange={(e) => setTone(e.target.value)} placeholder="e.g. Warm, concise, no jargon. Offer a 20-minute call." />
      </label>
      {canEdit ? (
        <div className="flex items-center gap-3">
          <button
            type="button"
            className={primary}
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const result = await attempt(() => updateLeadSettingsAction({ icpText, toneText }));
                setMessage(result.ok ? { ok: true, text: "Saved." } : { ok: false, text: result.error });
                if (result.ok) router.refresh();
              })
            }
          >
            Save
          </button>
          {message ? <span className={`text-sm ${message.ok ? "text-emerald-400" : "text-red-400"}`}>{message.text}</span> : null}
        </div>
      ) : (
        <p className="text-xs text-zinc-500">Only Admins can change these.</p>
      )}
    </div>
  );
}

export type SourceView = { id: string; kind: "FORM" | "WEBHOOK"; name: string; publicId: string; isActive: boolean; leadCount: number };

function SecretNotice({ secret, endpoint }: { secret: string; endpoint: string }) {
  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-xs space-y-2">
      <p className="text-amber-200 font-semibold">Copy this signing secret now. It will not be shown again.</p>
      <code className="block break-all bg-zinc-950 rounded p-2 text-zinc-100">{secret}</code>
      <p className="text-zinc-400">Example request:</p>
      <pre className="whitespace-pre-wrap break-all bg-zinc-950 rounded p-2 text-zinc-300">{`BODY='{"external_id":"crm-123","name":"Asha Rao","email":"asha@example.com","company":"Rao Traders","message":"Need AP automation"}'
TS=$(date +%s)
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac '${secret}' -hex | sed 's/^.* //')
curl -X POST '${endpoint}' \\
  -H 'Content-Type: application/json' \\
  -H "X-NextFlow-Timestamp: $TS" \\
  -H "X-NextFlow-Signature: v1=$SIG" \\
  -d "$BODY"`}</pre>
    </div>
  );
}

export function LeadSourcesManager({ sources, origin, canEdit }: { sources: SourceView[]; origin: string; canEdit: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"FORM" | "WEBHOOK">("FORM");
  const [revealed, setRevealed] = useState<{ sourceId: string; secret: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const formUrl = (publicId: string) => `${origin}/f/${publicId}`;
  const webhookUrl = (publicId: string) => `${origin}/api/public/leads/${publicId}`;

  const act = (fn: () => Promise<{ ok: boolean; error?: string; data?: unknown }>, after?: (data: unknown) => void) =>
    startTransition(async () => {
      setError(null);
      const result = await attempt(fn);
      if (!result.ok) return setError(result.error ?? "Something went wrong.");
      after?.(result.data);
      router.refresh();
    });

  return (
    <div className="space-y-4">
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-2">
          <select className="rounded-md bg-zinc-900 border border-zinc-800 px-2 py-1.5 text-sm text-white" value={kind} onChange={(e) => setKind(e.target.value as "FORM" | "WEBHOOK")} aria-label="Source type">
            <option value="FORM">Hosted form</option>
            <option value="WEBHOOK">Signed webhook</option>
          </select>
          <input className={`${inputClass} w-64`} placeholder="Name, e.g. Website contact form" value={name} onChange={(e) => setName(e.target.value)} />
          <button
            type="button"
            className={primary}
            disabled={pending || !name.trim()}
            onClick={() =>
              act(
                () => createLeadSourceAction({ kind, name }),
                (data) => {
                  const created = data as { id: string; secret: string | null };
                  if (created.secret) setRevealed({ sourceId: created.id, secret: created.secret });
                  setName("");
                }
              )
            }
          >
            Add source
          </button>
        </div>
      ) : null}
      {error ? <p className="text-sm text-red-400">{error}</p> : null}

      <ul className="space-y-3">
        {sources.map((source) => (
          <li key={source.id} className={`rounded-lg border p-3 text-sm space-y-2 ${source.isActive ? "border-zinc-800" : "border-zinc-900 opacity-60"}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{source.name}</span>
              <span className="text-xs text-zinc-500">{source.kind === "FORM" ? "Hosted form" : "Webhook"} · {source.leadCount} lead{source.leadCount === 1 ? "" : "s"}{source.isActive ? "" : " · disabled"}</span>
              {canEdit ? (
                <span className="ml-auto flex gap-2">
                  {source.kind === "WEBHOOK" ? (
                    <button
                      type="button"
                      className={secondary}
                      disabled={pending}
                      onClick={() => act(() => rotateWebhookSecretAction(source.id), (data) => setRevealed({ sourceId: source.id, secret: (data as { secret: string }).secret }))}
                    >
                      Rotate secret
                    </button>
                  ) : null}
                  <button type="button" className={secondary} disabled={pending} onClick={() => act(() => setLeadSourceActiveAction(source.id, !source.isActive))}>
                    {source.isActive ? "Disable" : "Enable"}
                  </button>
                </span>
              ) : null}
            </div>
            {source.kind === "FORM" ? (
              <div className="text-xs text-zinc-400 space-y-1">
                <p>Share this link or embed it on your site:</p>
                <a className="block underline break-all text-zinc-200" href={formUrl(source.publicId)} target="_blank" rel="noreferrer">{formUrl(source.publicId)}</a>
                <code className="block break-all bg-zinc-950 rounded p-2 text-zinc-300">{`<iframe src="${formUrl(source.publicId)}" width="100%" height="560" style="border:0"></iframe>`}</code>
              </div>
            ) : (
              <div className="text-xs text-zinc-400 space-y-1">
                <p>POST signed JSON to:</p>
                <code className="block break-all bg-zinc-950 rounded p-2 text-zinc-300">{webhookUrl(source.publicId)}</code>
              </div>
            )}
            {revealed?.sourceId === source.id ? <SecretNotice secret={revealed.secret} endpoint={webhookUrl(source.publicId)} /> : null}
          </li>
        ))}
        {sources.length === 0 ? <li className="text-sm text-zinc-500">No sources yet. Leads can still be added by hand.</li> : null}
      </ul>
    </div>
  );
}
