import type { ReactNode } from "react";

export function PageHeader({ title, description }: { title: string; description?: string }) {
  return (
    <div className="border-b border-zinc-800/60 px-4 sm:px-8 py-8">
      <h1 className="text-3xl font-bold tracking-tight text-white">{title}</h1>
      {description ? <p className="text-zinc-400 mt-2 text-sm">{description}</p> : null}
    </div>
  );
}

export function ComingSoon({ title, description, day }: { title: string; description: string; day: string }) {
  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <PageHeader title={title} />
      <div className="max-w-3xl px-4 sm:px-8 py-10">
        <div className="rounded-2xl border border-dashed border-zinc-800 p-8">
          <p className="text-xs font-semibold uppercase tracking-widest text-purple-400">Planned for {day}</p>
          <p className="mt-3 text-zinc-300">{description}</p>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-zinc-800 p-8 text-sm text-zinc-400">{children}</div>;
}
