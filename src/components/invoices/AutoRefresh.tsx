"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { requestJson } from "@/lib/requests";

// Re-renders the server page every few seconds while background work is running.
export function AutoRefresh({ active, intervalMs = 3000 }: { active: boolean; intervalMs?: number }) {
  const router = useRouter();

  useEffect(() => {
    if (!active) return;
    // A refresh without a connection makes Next.js load the address again, which
    // leaves the person on the browser's "no internet" page. So: ask first.
    const timer = window.setInterval(async () => {
      if ((await requestJson("/api/health", { timeoutMs: intervalMs })).ok) router.refresh();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [active, intervalMs, router]);

  return null;
}
