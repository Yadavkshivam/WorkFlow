import { Handle, Position, useNodeConnections } from '@xyflow/react';
import { FormattedOutput } from '@/components/FormattedOutput';

export function ResponseNode({ data, id }: { data: any; id: string }) {
  const resultConnections = useNodeConnections({
    id,
    handleType: 'target',
    handleId: 'result',
  });

  const executionStatus = data.executionStatus;
  return (
    <div className={`bg-white dark:bg-zinc-900 border-2 rounded-xl shadow-lg w-96 transition-all ${
      executionStatus === 'running'
        ? 'execution-glow border-indigo-300 dark:border-indigo-400'
        : executionStatus === 'failed'
          ? 'border-red-300 dark:border-red-700'
          : executionStatus === 'success'
            ? 'border-emerald-200 dark:border-emerald-800'
            : 'border-zinc-200 dark:border-zinc-700'
    }`}>
      <div className="bg-zinc-100 dark:bg-zinc-800 p-3 rounded-t-xl border-b border-zinc-200 dark:border-zinc-700 font-semibold text-zinc-800 dark:text-zinc-200 flex items-center justify-between">
        <span>Response</span>
      </div>
      <div className="p-4">
        <Handle
          type="target"
          position={Position.Left}
          id="result"
          className="w-3 h-3 bg-purple-500 border-2 border-white dark:border-zinc-900"
        />
        <div className="text-sm text-zinc-500 dark:text-zinc-400 flex flex-col">
          <label className="font-medium text-xs mb-2">Result</label>
          <div className={`p-3 rounded text-sm leading-relaxed min-h-[96px] max-h-80 overflow-y-auto border ${
            resultConnections.length > 0
              ? 'bg-purple-500/10 border-purple-500/30'
              : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800'
          }`}>
            <FormattedOutput value={data.output ?? data.result} />
          </div>
        </div>
      </div>
    </div>
  );
}
