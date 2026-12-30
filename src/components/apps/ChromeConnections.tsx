'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { loadChromes, removeChrome } from '@/actions/chrome';
import type { ChromeSummary } from '@/modules/apps/chrome';
import { CHROME_STORE_URL } from '@/lib/site';

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** The connected Chrome extensions: the person's own, and everyone's for an Admin. */
export function ChromeConnections({ canAdmin }: { canAdmin: boolean }) {
  const [chromes, setChromes] = useState<ChromeSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const result = await loadChromes().catch(() => null);
    if (result?.ok) setChromes(result.data);
    else setError(result?.error ?? 'The list could not be loaded. Check your connection and reload the page.');
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const disconnect = async (chrome: ChromeSummary) => {
    if (!confirm(`Disconnect ${chrome.device} of ${chrome.person}? The extension there stops working until it is connected again.`)) return;
    setError(null);
    const result = await removeChrome(chrome.id).catch(() => null);
    if (!result?.ok) setError(result?.error ?? 'It could not be disconnected. Try again.');
    void refresh();
  };

  return (
    <div className="space-y-4 text-sm">
      <div className="text-zinc-400">
        <p>Use your tools on any web page: right-click text or a picture, and put the answer back where you need it.</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          {CHROME_STORE_URL ? (
            <li><a href={CHROME_STORE_URL} target="_blank" rel="noreferrer" className="text-purple-300 underline underline-offset-2">Add the NextFlow extension to Chrome</a>.</li>
          ) : (
            <li>Add the NextFlow extension to Chrome. <a href="/docs#chrome" className="text-purple-300 underline underline-offset-2">How to add it from a file</a></li>
          )}
          <li>Click its icon and press <strong className="font-semibold text-zinc-200">Connect</strong>. This website opens and shows what will be connected.</li>
          <li>Press <strong className="font-semibold text-zinc-200">Connect</strong> there. Every published tool is now in Chrome, also the ones published later.</li>
        </ol>
      </div>
      {error && <p role="alert" className="text-red-400">{error}</p>}
      {!chromes && !error && <Loader2 aria-label="Loading" className="h-5 w-5 animate-spin text-zinc-500" />}
      {chromes?.length === 0 && <p className="text-zinc-500">{canAdmin ? 'Nobody has connected Chrome yet.' : 'You have not connected Chrome yet.'}</p>}
      {chromes && chromes.length > 0 && (
        <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800">
          {chromes.map((chrome) => (
            <li key={chrome.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block break-all font-medium text-zinc-200">{chrome.person}{chrome.mine && ' (you)'}</span>
                <span suppressHydrationWarning className="block text-xs text-zinc-500">
                  {chrome.device} · connected {day(chrome.createdAt)} · {chrome.lastUsedAt ? `last used ${day(chrome.lastUsedAt)}` : 'not used yet'}
                </span>
              </span>
              <button type="button" onClick={() => disconnect(chrome)} aria-label={`Disconnect ${chrome.device} of ${chrome.person}`}
                className="rounded-md border border-zinc-700 px-3 py-1.5 text-xs text-zinc-200 hover:border-red-500 hover:text-red-300">
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
