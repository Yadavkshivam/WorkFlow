'use client';

import { FormattedOutput } from '@/components/FormattedOutput';
import { humanize } from '@/modules/apps/fields';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function Scalar({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === '') return <span className="text-zinc-500">—</span>;
  if (typeof value === 'boolean') {
    return (
      <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${value ? 'bg-emerald-500/15 text-emerald-300' : 'bg-zinc-700/60 text-zinc-300'}`}>
        {value ? 'Yes' : 'No'}
      </span>
    );
  }
  if (typeof value === 'number') return <span className="font-semibold text-white tabular-nums">{value}</span>;
  if (typeof value === 'string') {
    return value.includes('\n') || value.length > 160 || value.startsWith('data:image/')
      ? <div className="text-sm text-zinc-200"><FormattedOutput value={value} /></div>
      : <span className="text-zinc-200 whitespace-pre-wrap">{value}</span>;
  }
  return <OutputView value={value} nested />;
}

function ObjectTable({ rows }: { rows: Record<string, unknown>[] }) {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))].slice(0, 12);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-zinc-700">
            {columns.map((column) => (
              <th key={column} className="text-left font-medium text-zinc-400 py-2 pr-4 whitespace-nowrap">{humanize(column)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-b border-zinc-800 align-top">
              {columns.map((column) => (
                <td key={column} className="py-2 pr-4"><Scalar value={row[column]} /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Renders a run result: text as formatted text, an object as labelled values,
// a list of objects as a table, a list of strings as bullets.
export function OutputView({ value, nested = false }: { value: unknown; nested?: boolean }) {
  if (value === null || value === undefined || value === '') {
    return <p className="text-sm text-zinc-500">No result.</p>;
  }

  if (typeof value === 'string') {
    return <div className="text-sm text-zinc-200 leading-relaxed"><FormattedOutput value={value} /></div>;
  }

  if (Array.isArray(value)) {
    if (value.length > 0 && value.every(isPlainObject)) return <ObjectTable rows={value} />;
    return (
      <ul className="list-disc pl-5 space-y-1 text-sm text-zinc-200">
        {value.map((item, index) => (
          <li key={index}><Scalar value={item} /></li>
        ))}
      </ul>
    );
  }

  if (isPlainObject(value)) {
    return (
      <dl className={nested ? 'space-y-2' : 'divide-y divide-zinc-800'}>
        {Object.entries(value).map(([key, item]) => (
          <div key={key} className={nested ? '' : 'py-3 first:pt-0 last:pb-0 grid gap-1 sm:grid-cols-[160px_minmax(0,1fr)] sm:gap-4'}>
            <dt className="text-xs font-medium uppercase tracking-wide text-zinc-400 sm:pt-0.5">{humanize(key)}</dt>
            <dd className="min-w-0"><Scalar value={item} /></dd>
          </div>
        ))}
      </dl>
    );
  }

  return <Scalar value={value} />;
}
