import { SITE } from "@/lib/site";

// Wrapper for the legal templates. The banner stays until the
// NEXT_PUBLIC_LEGAL_REVIEWED flag is set after a lawyer has reviewed the text.
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  const reviewed = process.env.NEXT_PUBLIC_LEGAL_REVIEWED === "true";
  return (
    <article className="mx-auto max-w-3xl px-6 py-16">
      {!reviewed ? (
        <p className="mb-8 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
          Template — not legal advice. Fill in the bracketed details and have a lawyer review this page before launch.
        </p>
      ) : null}
      <h1 className="text-3xl font-bold text-white">{title}</h1>
      <p className="mt-2 text-sm text-zinc-500">Last updated {updated} · {SITE.legalEntity}, {SITE.address}</p>
      <div className="mt-8 space-y-6 text-sm leading-relaxed text-zinc-300 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-white [&_h2]:mt-8 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1">
        {children}
      </div>
    </article>
  );
}
