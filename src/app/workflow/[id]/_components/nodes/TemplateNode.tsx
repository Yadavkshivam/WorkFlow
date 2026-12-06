import { Handle, Position } from '@xyflow/react';
import { FileText } from 'lucide-react';
import { useWorkflowStore } from '@/store/workflowStore';
import { FormattedOutput } from '@/components/FormattedOutput';

// Builds text from {{references}}: form inputs ({{inputs.name}}), and values
// connected to the Input handle by their handle name ({{Response}}, {{Result.score}}).
export function TemplateNode({ data, id }: { data: any; id: string }) {
  const executionStatus = data.executionStatus;
  return (
    <div className={`bg-white dark:bg-zinc-900 border-2 rounded-xl shadow-lg w-72 transition-all ${
      executionStatus === 'running'
        ? 'execution-glow border-sky-300 dark:border-sky-400'
        : executionStatus === 'failed'
          ? 'border-red-300 dark:border-red-700'
          : executionStatus === 'success'
            ? 'border-emerald-200 dark:border-emerald-800'
            : 'border-zinc-200 dark:border-zinc-700'
    }`}>
      <div className="bg-gradient-to-r from-sky-50 to-cyan-50 dark:from-sky-900/20 dark:to-cyan-900/20 p-3 rounded-t-xl border-b border-zinc-200 dark:border-zinc-700 flex items-center gap-2">
        <FileText className="w-4 h-4 text-sky-600" />
        <span className="font-semibold text-zinc-800 dark:text-zinc-200">Template</span>
      </div>
      <div className="p-3 space-y-3 relative">
        <Handle type="target" position={Position.Left} id="Input" className="!w-3 !h-3 top-[30px]" />
        <Handle type="source" position={Position.Right} id="Text" className="top-1/2" />
        <div className="space-y-1">
          <label className="text-[10px] font-medium text-zinc-500 uppercase tracking-wider">Text</label>
          <textarea
            className="w-full bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded p-1.5 text-xs h-28 nodrag font-mono"
            placeholder={'Hello {{inputs.name}},\n{{Response}}'}
            value={data.template || ''}
            onChange={(event) => useWorkflowStore.getState().updateNodeData(id, { template: event.target.value })}
          />
          <p className="text-[10px] text-zinc-400">Use {'{{inputs.field}}'} for form inputs and {'{{Handle}}'} for connected values.</p>
        </div>
        <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <label className="text-[10px] font-medium text-sky-600 uppercase tracking-wider">Output</label>
          <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-2 rounded text-xs min-h-[40px] max-h-32 overflow-y-auto mt-1 text-zinc-400">
            <FormattedOutput value={data.output} emptyText="Waiting for execution..." />
          </div>
        </div>
      </div>
    </div>
  );
}
