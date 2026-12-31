"use client";

import { CrashNotice } from "@/components/CrashNotice";

export default function AppError(props: { error: unknown; retry: () => void }) {
  return (
    <main className="min-h-dvh bg-zinc-950">
      <CrashNotice {...props} />
    </main>
  );
}
