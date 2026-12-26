import type { ReactNode } from 'react';
import { FormattedOutput } from '@/components/FormattedOutput';

// Frame shared by the platform nodes: status border, header, body, output.
export const nodeInput =
  'w-full bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded p-1.5 text-xs nodrag focus:outline-none focus:ring-1 focus:ring-purple-500';
export const nodeLabel = 'text-[10px] font-medium text-zinc-500 uppercase tracking-wider';

export function NodeShell({
  data,
  title,
  icon,
  accent,
  width = 'w-72',
  children,
  showOutput = true,
}: {
  data: any;
  title: string;
  icon: ReactNode;
  accent: string; // tailwind gradient classes for the header
  width?: string;
  children: ReactNode;
  showOutput?: boolean;
}) {
  const status = data.executionStatus;
  return (
    <div className={`bg-white dark:bg-zinc-900 border-2 rounded-xl shadow-lg ${width} transition-all ${
      status === 'running'
        ? 'execution-glow border-indigo-300 dark:border-indigo-400'
        : status === 'failed'
          ? 'border-red-300 dark:border-red-700'
          : status === 'waiting'
            ? 'border-amber-300 dark:border-amber-600'
            : status === 'skipped'
              ? 'border-dashed border-zinc-300 dark:border-zinc-700 opacity-60'
              : status === 'success'
                ? 'border-emerald-200 dark:border-emerald-800'
                : 'border-zinc-200 dark:border-zinc-700'
    }`}>
      <div className={`${accent} p-3 rounded-t-xl border-b border-zinc-200 dark:border-zinc-700 flex items-center justify-between gap-2`}>
        <span className="flex items-center gap-2 font-semibold text-zinc-800 dark:text-zinc-200">{icon}{title}</span>
        {status === 'waiting' && <span className="text-[10px] font-semibold text-amber-600">Waiting for review</span>}
        {status === 'skipped' && <span className="text-[10px] text-zinc-500">Skipped</span>}
      </div>
      <div className="p-3 space-y-3 relative">
        {children}
        {data.executionError && <p className="text-[11px] text-red-500 break-words">{String(data.executionError)}</p>}
        {showOutput && (
          <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800">
            <label className={nodeLabel}>Output</label>
            <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-2 rounded text-xs min-h-[36px] max-h-36 overflow-y-auto mt-1 text-zinc-400">
              <FormattedOutput value={data.output} emptyText={status === 'running' ? 'Running...' : 'Waiting for execution...'} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
