import { Handle, Position, useNodeConnections } from '@xyflow/react';
import { Crop } from 'lucide-react';
import Image from 'next/image';
import { useWorkflowStore } from '@/store/workflowStore';

export function CropImageNode({ data, id }: { data: any; id: string }) {
  const inputConnections = useNodeConnections({
    id,
    handleType: 'target',
    handleId: 'Input Image',
  });

  const executionStatus = data.executionStatus;
  const updateData = (key: string, value: string) => {
    useWorkflowStore.getState().updateNodeData(id, { [key]: parseFloat(value) || 0 });
  };

  return (
    <div className={`bg-white dark:bg-zinc-900 border-2 rounded-xl shadow-lg w-64 transition-all ${
      executionStatus === 'running'
        ? 'execution-glow border-indigo-300 dark:border-indigo-400'
        : executionStatus === 'failed'
          ? 'border-red-300 dark:border-red-700'
          : executionStatus === 'success'
            ? 'border-emerald-200 dark:border-emerald-800'
            : 'border-zinc-200 dark:border-zinc-700'
    }`}>
      <div className="bg-zinc-100 dark:bg-zinc-800 p-3 rounded-t-xl border-b border-zinc-200 dark:border-zinc-700 flex items-center gap-2">
        <Crop className="w-4 h-4 text-pink-600" />
        <span className="font-semibold text-zinc-800 dark:text-zinc-200">Crop Image</span>
      </div>
      
      <div className="p-3 space-y-3 relative">
        <Handle type="target" position={Position.Left} id="Input Image" className="!w-3 !h-3 top-[30px]" />
        <Handle
          type="source"
          position={Position.Right}
          id="Output Image"
          className="!w-4 !h-4 !bg-pink-500 !border-pink-200 top-1/2"
        />

        <div className="space-y-1">
          <label className="text-[10px] font-medium text-zinc-500 uppercase tracking-wider">Input Image *</label>
          <div className={`w-full rounded p-1.5 text-xs truncate border ${
            inputConnections.length > 0
              ? 'bg-pink-500/10 border-pink-500/30 text-pink-300'
              : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-400'
          }`}>
            {inputConnections.length > 0 ? "Connected" : "Must be connected"}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label className="text-[10px] font-medium text-zinc-500">X Position (%)</label>
            <input type="number" value={data.x ?? 0} onChange={(e) => updateData('x', e.target.value)} className="w-full bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded p-1 text-xs nodrag" />
          </div>
          <div className="space-y-1">
            <label className="text-[10px] font-medium text-zinc-500">Y Position (%)</label>
            <input type="number" value={data.y ?? 0} onChange={(e) => updateData('y', e.target.value)} className="w-full bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded p-1 text-xs nodrag" />
          </div>
          <div className="space-y-1">
            <label className="text-[10px] font-medium text-zinc-500">Width (%)</label>
            <input type="number" value={data.width ?? 100} onChange={(e) => updateData('width', e.target.value)} className="w-full bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded p-1 text-xs nodrag" />
          </div>
          <div className="space-y-1">
            <label className="text-[10px] font-medium text-zinc-500">Height (%)</label>
            <input type="number" value={data.height ?? 100} onChange={(e) => updateData('height', e.target.value)} className="w-full bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded p-1 text-xs nodrag" />
          </div>
        </div>

        {data.output && (
          <div className="space-y-1">
            <label className="text-[10px] font-medium text-zinc-500 uppercase tracking-wider">Output Image</label>
            <div className="w-full rounded border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-2">
              <Image unoptimized src={data.output} alt="Cropped output" width={256} height={80} className="w-full h-20 object-cover rounded" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
