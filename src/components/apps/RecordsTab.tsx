'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { loadAppRecords, removeAppRecord } from '@/actions/apps';
import { humanize } from '@/modules/apps/fields';
import { attempt } from '@/lib/requests';
import { LocalTime } from '@/components/LocalTime';

type AppRecordRow = { id: string; collection: string; data: unknown; createdAt: string; runId: string | null };

function cell(value: unknown) {
  if (value == null || value === '') return '—';
  if (Array.isArray(value)) return value.map((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item))).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

// Rows saved by the workflow's "Save record" steps.
export function RecordsTab({ appId, canEdit }: { appId: string; canEdit: boolean }) {
  const [records, setRecords] = useState<AppRecordRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [collection, setCollection] = useState<string>('all');

  const refresh = useCallback(async () => {
    const result = await attempt(() => loadAppRecords(appId));
    setError(result.ok ? null : result.error);
    if (result.ok) setRecords(result.data as AppRecordRow[]);
  }, [appId]);

  useEffect(() => {
    // Loads once on mount; the Refresh button reloads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  if (!records && error) {
    return <p role="alert" className="text-sm text-red-400">{error} <button type="button" onClick={refresh} className="underline">Try again</button></p>;
  }
  if (!records) return <Loader2 className="h-5 w-5 animate-spin text-zinc-500" />;

  const collections = [...new Set(records.map((record) => record.collection))];
  const shown = collection === 'all' ? records : records.filter((record) => record.collection === collection);
  const rows = shown.map((record) => ({
    ...record,
    values: record.data && typeof record.data === 'object' && !Array.isArray(record.data) ? (record.data as Record<string, unknown>) : { value: record.data },
  }));
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row.values)))].slice(0, 10);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-zinc-400">{records.length} record{records.length === 1 ? '' : 's'} saved by this app&apos;s Save Record steps.</p>
        {collections.length > 1 && (
          <select className="rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1 text-sm" value={collection} onChange={(event) => setCollection(event.target.value)}>
            <option value="all">All collections</option>
            {collections.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        )}
        <button type="button" onClick={refresh} className="ml-auto inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white">
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}

      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-700 py-12 text-center text-sm text-zinc-500">
          No records yet. Add a Save Record step to the workflow to keep results here.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-700 text-left text-zinc-400">
                <th className="py-2 pr-4 font-medium whitespace-nowrap">Saved</th>
                {collections.length > 1 && <th className="py-2 pr-4 font-medium">Collection</th>}
                {columns.map((column) => <th key={column} className="py-2 pr-4 font-medium whitespace-nowrap">{humanize(column)}</th>)}
                {canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-zinc-800 align-top">
                  <td className="py-2 pr-4 whitespace-nowrap text-zinc-500"><LocalTime iso={row.createdAt} style="full" /></td>
                  {collections.length > 1 && <td className="py-2 pr-4 text-zinc-400">{row.collection}</td>}
                  {columns.map((column) => (
                    <td key={column} className="py-2 pr-4 max-w-xs break-words text-zinc-200">{cell(row.values[column])}</td>
                  ))}
                  {canEdit && (
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        title="Delete record"
                        className="text-zinc-500 hover:text-red-400"
                        onClick={async () => {
                          if (!confirm('Delete this record?')) return;
                          const result = await attempt(() => removeAppRecord(appId, row.id));
                          if (result.ok) void refresh();
                          else setError(result.error);
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
