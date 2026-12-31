"use client";

import { useEffect } from "react";
import Link from "next/link";
import * as Sentry from "@sentry/nextjs";

/** What a person sees when a page breaks: the menu stays, and trying again is one press. */
export function CrashNotice({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;
  return (
    <div role="alert" className="mx-auto w-full max-w-xl px-4 py-16 text-zinc-300 sm:px-8">
      <h1 className="text-2xl font-bold text-white">Something went wrong</h1>
      <p className="mt-3">This page could not be shown. What you saved before is safe.</p>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <button type="button" onClick={retry} className="rounded-lg bg-purple-600 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-500">Try again</button>
        <Link href="/w" className="text-sm underline underline-offset-2">Go to the overview</Link>
      </div>
      {digest && <p className="mt-6 text-xs text-zinc-500">If it happens again, tell support this number: {digest}</p>}
    </div>
  );
}
