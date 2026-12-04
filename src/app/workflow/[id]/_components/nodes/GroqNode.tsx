import { Handle, Position, useNodeConnections } from '@xyflow/react';
import { Settings2, Zap } from 'lucide-react';
import { useWorkflowStore } from '@/store/workflowStore';
import { FormattedOutput } from '@/components/FormattedOutput';

export function GroqNode({ data, id }: { data: any; id: string }) {
  const promptConnections = useNodeConnections({
    id,
    handleType: 'target',
    handleId: 'Prompt',
  });
  const imageConnections = useNodeConnections({
    id,
    handleType: 'target',
    handleId: 'Image (Vision)',
  });
  const systemPromptConnections = useNodeConnections({
    id,
    handleType: 'target',
    handleId: 'System Prompt',
  });

  const executionStatus = data.executionStatus;
  return (
    <div className={`bg-white dark:bg-zinc-900 border-2 rounded-xl shadow-lg w-72 transition-all ${
      executionStatus === 'running'
        ? 'execution-glow border-orange-300 dark:border-orange-400'
        : executionStatus === 'failed'
          ? 'border-red-300 dark:border-red-700'
          : executionStatus === 'success'
            ? 'border-emerald-200 dark:border-emerald-800'
            : 'border-zinc-200 dark:border-zinc-700'
    }`}>
      <div className="bg-gradient-to-r from-orange-50 to-amber-50 dark:from-orange-900/20 dark:to-amber-900/20 p-3 rounded-t-xl border-b border-zinc-200 dark:border-zinc-700 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Zap className="w-4 h-4 text-orange-600" />
          <span className="font-semibold text-zinc-800 dark:text-zinc-200">Groq Llama 3</span>
        </div>
      </div>
      
      <div className="p-3 space-y-3 relative">
        {/* Handles */}
        <Handle type="target" position={Position.Left} id="Prompt" className="!w-3 !h-3 top-[30px]" />
        <Handle type="target" position={Position.Left} id="System Prompt" className="!w-3 !h-3 top-[70px]" />
        <Handle
          type="target"
          position={Position.Left}
          id="Image (Vision)"
          className="!w-4 !h-4 !bg-orange-500 !border-orange-200 top-[143px]"
        />
        <Handle type="target" position={Position.Left} id="Video / Audio / File" className="!w-3 !h-3 top-[180px]" />
        
        <Handle type="source" position={Position.Right} id="Response" className="top-1/2" />

        {/* Inputs */}
        <div className="space-y-1">
          <label className="text-[10px] font-medium text-zinc-500 uppercase tracking-wider">Prompt *</label>
          <input 
            className="w-full bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded p-1.5 text-xs nodrag disabled:opacity-60 disabled:cursor-not-allowed" 
            placeholder={promptConnections.length > 0 ? "Connected input overrides this" : "Connect or type..."} 
            value={data.prompt || ""}
            disabled={promptConnections.length > 0}
            onChange={(e) => useWorkflowStore.getState().updateNodeData(id, { prompt: e.target.value })}
          />
        </div>

        <div className="space-y-1">
          <label className="text-[10px] font-medium text-zinc-500 uppercase tracking-wider">System Prompt</label>
          <textarea 
            className="w-full bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded p-1.5 text-xs h-12 nodrag disabled:opacity-60 disabled:cursor-not-allowed" 
            placeholder="You are a helpful assistant..." 
            value={data.systemPrompt || ""}
            disabled={systemPromptConnections.length > 0}
            onChange={(e) => useWorkflowStore.getState().updateNodeData(id, { systemPrompt: e.target.value })}
          />
        </div>

        <div className="space-y-1">
          <label className="text-[10px] font-medium text-zinc-500 uppercase tracking-wider">Image (Vision)</label>
          <div className={`w-full rounded p-1.5 text-xs text-center border border-dashed ${
            imageConnections.length > 0
              ? 'bg-orange-500/10 border-orange-500/40 text-orange-300'
              : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-300 dark:border-zinc-700 text-zinc-400'
          }`}>
            {imageConnections.length > 0 ? `${imageConnections.length} image input${imageConnections.length === 1 ? '' : 's'} connected` : 'Connect image(s)'}
          </div>
        </div>

        {/* Settings Collapsible */}
        <details className="group border border-zinc-200 dark:border-zinc-800 rounded">
          <summary className="text-xs font-medium p-2 cursor-pointer flex items-center justify-between text-zinc-600 dark:text-zinc-400 marker:content-none">
            <span className="flex items-center gap-1.5"><Settings2 className="w-3 h-3"/> Settings</span>
            <span className="text-[10px] opacity-50 group-open:rotate-180 transition-transform">▼</span>
          </summary>
          <div className="p-2 pt-0 text-[10px] border-t border-zinc-200 dark:border-zinc-800 space-y-2">
            <div className="flex justify-between"><span>Temperature</span><span>0.7</span></div>
            <div className="flex justify-between"><span>Max Tokens</span><span>1024</span></div>
          </div>
        </details>

        {/* Inline Response Area */}
        <div className="mt-4 pt-3 border-t border-zinc-200 dark:border-zinc-800">
           <label className="text-[10px] font-medium text-orange-600 uppercase tracking-wider">Output Response</label>
           <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-2 rounded text-xs min-h-[56px] max-h-44 overflow-y-auto mt-1 text-zinc-400">
             <FormattedOutput value={data.output} emptyText={executionStatus === 'running' ? "Running..." : "Waiting for execution..."} />
           </div>
        </div>
      </div>
    </div>
  );
}
