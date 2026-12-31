'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronRight, CheckCircle2, XCircle, Clock } from 'lucide-react';

import { pollUntilDone } from '@/lib/requests';
import { loadCanvasRun, runEnded } from './canvas/useWorkflowRun';

type NodeDetail = {
  id: string;
  name: string;
  status: 'success' | 'failed' | 'running';
  duration?: number;
  output?: string;
  error?: string;
};

type Run = {
  id: string;
  startedAt: Date;
  status: string; // "success" | "failed" | "partial" | "running"
  duration: number | null;
  scope: string; // "full" | "partial" | "single"
  nodeDetails: any;
};

function formatDuration(duration?: number | null) {
  if (!duration) return null;
  if (duration < 1000) return `${duration}ms`;
  return `${(duration / 1000).toFixed(duration >= 10_000 ? 1 : 2)}s`;
}

function formatRunTimestamp(date: Date | string) {
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
    timeZone: "UTC",
  }).format(new Date(date));
}

export function HistoryPanel({ runs }: { runs: Run[] }) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const router = useRouter();

  // Also runs that were started elsewhere: the published tool, a schedule.
  const running = runs?.find((run) => run.status === 'running')?.id;
  useEffect(() => {
    if (!running) return;
    const stop = new AbortController();
    void pollUntilDone((signal) => loadCanvasRun(running, signal), { isDone: runEnded, everyMs: 4_000, signal: stop.signal }).then((answer) => {
      if (answer?.ok) router.refresh();
    });
    return () => stop.abort();
  }, [running, router]);

  if (!runs || runs.length === 0) {
    return (
      <div className="p-4 text-sm text-zinc-500 dark:text-zinc-400 text-center mt-10">
        No workflow runs yet.
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      {runs.map((run) => {
        const isExpanded = expandedId === run.id;
        const rawDetails = typeof run.nodeDetails === 'string'
          ? JSON.parse(run.nodeDetails)
          : (run.nodeDetails ?? []);

        // Normalise: API saves outputs as { nodeId: value }, not NodeDetail[]
        let details: NodeDetail[];
        if (Array.isArray(rawDetails)) {
          details = rawDetails;
        } else if (rawDetails && typeof rawDetails === 'object') {
          // Convert { nodeId: output } record to NodeDetail array
          details = Object.entries(rawDetails).map(([id, output]) => ({
            id,
            name: id.substring(0, 8),
            status: 'success' as const,
            output: typeof output === 'string'
              ? (output.startsWith('data:image/') ? '[Image Output]' : output.slice(0, 120))
              : JSON.stringify(output)?.slice(0, 120),
          }));
        } else {
          details = [];
        }
        
        let headerColor = "bg-zinc-50 dark:bg-zinc-900";
        if (run.status === 'success') headerColor = "bg-emerald-50 dark:bg-emerald-900/20";
        if (run.status === 'failed') headerColor = "bg-red-50 dark:bg-red-900/20";
        if (run.status === 'partial') headerColor = "bg-yellow-50 dark:bg-yellow-900/20";
        if (run.status === 'running') headerColor = "bg-blue-50 dark:bg-blue-900/20";

        return (
          <div key={run.id} className="border-b border-zinc-200 dark:border-zinc-800">
            <div 
              className={`p-3 cursor-pointer flex items-center justify-between hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors ${headerColor}`}
              onClick={() => setExpandedId(isExpanded ? null : run.id)}
            >
              <div className="flex items-center gap-2 overflow-hidden">
                {isExpanded ? <ChevronDown className="w-4 h-4 text-zinc-400 flex-shrink-0" /> : <ChevronRight className="w-4 h-4 text-zinc-400 flex-shrink-0" />}
                <div className="truncate">
                  <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 truncate">
                    Run #{run.id.substring(0, 6)}
                  </p>
                  <p suppressHydrationWarning className="text-[10px] text-zinc-500">
                    {formatRunTimestamp(run.startedAt)} ({run.scope})
                  </p>
                </div>
              </div>
              
              <div className="flex flex-col items-end gap-1 flex-shrink-0">
                 <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                    run.status === 'success' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-400' :
                    run.status === 'failed' ? 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-400' :
                    run.status === 'running' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-400 animate-pulse' :
                    'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/50 dark:text-yellow-400'
                 }`}>
                   {run.status}
                 </span>
                 {formatDuration(run.duration) && <span className="text-[10px] text-zinc-500">{formatDuration(run.duration)}</span>}
              </div>
            </div>

            {isExpanded && (
              <div className="p-3 bg-white dark:bg-zinc-950 text-xs font-mono">
                {details.length === 0 ? (
                  <div className="text-zinc-400 italic">No node details available</div>
                ) : (
                  <div className="space-y-2">
                    {details.map((node, idx) => (
                      <div key={node.id} className="flex flex-col gap-1 border-l-2 border-zinc-200 dark:border-zinc-800 pl-3 relative">
                        <div className="flex items-center gap-2">
                          <span className="absolute -left-[5px] top-1.5 w-2 h-2 rounded-full bg-zinc-300 dark:bg-zinc-700" />
                          <span className="font-semibold text-zinc-700 dark:text-zinc-300 truncate w-24" title={node.name}>{node.name}</span>
                          
                          {node.status === 'success' && <CheckCircle2 className="w-3 h-3 text-emerald-500" />}
                          {node.status === 'failed' && <XCircle className="w-3 h-3 text-red-500" />}
                          {node.status === 'running' && <Clock className="w-3 h-3 text-blue-500 animate-pulse" />}
                          
                          {formatDuration(node.duration) && <span className="text-zinc-400">{formatDuration(node.duration)}</span>}
                          
                          <span className="text-purple-600 dark:text-purple-400 truncate flex-1">
                            → {node.output || (node.error ? `Error: ${node.error}` : '...')}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
