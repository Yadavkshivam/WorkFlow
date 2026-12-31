"use client";

import { useSyncExternalStore } from "react";

const STYLES = {
  short: { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" },
  full: { dateStyle: "medium", timeStyle: "medium" },
  date: { day: "numeric", month: "short", year: "numeric" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;

const never = () => () => {};

/**
 * A moment in the time zone and language of the person looking. The server
 * knows neither, so its page says UTC, and the browser puts it right as soon as
 * it takes over (suppressHydrationWarning would leave the server's text there).
 */
export function LocalTime({ iso, style = "short" }: { iso: string | Date | null; style?: keyof typeof STYLES }) {
  const date = iso === null ? null : new Date(iso);
  const text = useSyncExternalStore(
    never,
    () => date?.toLocaleString(undefined, STYLES[style]),
    () => date && `${date.toLocaleString("en-US", { ...STYLES[style], timeZone: "UTC" })}${style === "date" ? "" : " UTC"}`
  );
  if (!date) return <span>—</span>;
  return <time dateTime={date.toISOString()}>{text}</time>;
}
