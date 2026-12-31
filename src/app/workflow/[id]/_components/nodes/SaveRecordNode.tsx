import { Handle, Position } from '@xyflow/react';
import { Database } from 'lucide-react';
import { useWorkflowStore } from '@/store/workflowStore';
import { NodeShell, nodeInput, nodeLabel } from './NodeShell';

// Save record: keeps the connected value in this workflow's record store,
// shown on the app's Records tab.
export function SaveRecordNode({ data, id }: { data: any; id: string }) {
  return (
    <NodeShell data={data} title="Save Record" icon={<Database className="w-4 h-4 text-indigo-600" />} accent="bg-gradient-to-r from-indigo-50 to-violet-50 dark:from-indigo-900/20 dark:to-violet-900/20">
      <Handle type="target" position={Position.Left} id="Input" className="!w-3 !h-3 top-[30px]" />
      <Handle type="source" position={Position.Right} id="Record" className="!w-3 !h-3 top-[30px]" />
      <div className="space-y-1">
        <label className={nodeLabel}>Collection</label>
        <input className={nodeInput} placeholder="records" value={data.collection ?? ''}
          onChange={(event) => useWorkflowStore.getState().updateNodeData(id, { collection: event.target.value })} />
      </div>
      <p className="text-[10px] text-zinc-400">Saves an object as one row (other values as &#123;value&#125;). Files are not stored.</p>
    </NodeShell>
  );
}
