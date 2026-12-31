'use client';

import { useActionState } from 'react';
import { connectChrome } from '@/actions/chrome';

export function ConnectForm({ fields, cancelUrl }: { fields: Record<string, string>; cancelUrl: string }) {
  const [result, connect, pending] = useActionState(connectChrome, null);
  return (
    <form action={connect} className="mt-6 space-y-3">
      {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <button type="submit" disabled={pending} className="w-full rounded-lg bg-purple-600 px-5 py-3 font-semibold text-white hover:bg-purple-500 disabled:opacity-60">
        {pending ? 'Connecting…' : 'Connect'}
      </button>
      <a href={cancelUrl} className="block w-full rounded-lg border border-zinc-700 px-5 py-3 text-center text-sm font-medium text-zinc-200 hover:border-zinc-500">Cancel</a>
      {result && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">{result.error}</p>}
    </form>
  );
}
