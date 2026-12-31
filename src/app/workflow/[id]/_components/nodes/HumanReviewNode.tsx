import { Handle, Position } from '@xyflow/react';
import { UserCheck } from 'lucide-react';
import { useWorkflowStore } from '@/store/workflowStore';
import { NodeShell, nodeInput, nodeLabel } from './NodeShell';

// Human review: the run pauses here until someone approves (optionally after
// editing the value) or rejects it, in the app or on the Approvals page.
export function HumanReviewNode({ data, id }: { data: any; id: string }) {
  const update = (patch: Record<string, unknown>) => useWorkflowStore.getState().updateNodeData(id, patch);
  return (
    <NodeShell data={data} title="Human Review" icon={<UserCheck className="w-4 h-4 text-amber-600" />} accent="bg-gradient-to-r from-orange-50 to-amber-50 dark:from-orange-900/20 dark:to-amber-900/20">
      <Handle type="target" position={Position.Left} id="Input" className="!w-3 !h-3 top-[30px]" />
      <div className="space-y-1">
        <label className={nodeLabel}>Title</label>
        <input className={nodeInput} placeholder="Check the extracted invoice" value={data.title ?? ''}
          onChange={(event) => update({ title: event.target.value })} />
      </div>
      <div className="space-y-1">
        <label className={nodeLabel}>Instructions for the reviewer</label>
        <textarea className={`${nodeInput} h-14`} placeholder="Compare the total with the PDF before approving." value={data.instructions ?? ''}
          onChange={(event) => update({ instructions: event.target.value })} />
      </div>
      <div className="flex flex-col items-end gap-3 pr-1 text-[11px] font-semibold">
        <span className="relative text-emerald-600">Approved
          <Handle type="source" position={Position.Right} id="Approved" className="!w-3 !h-3 !bg-emerald-500 !-right-[19px]" />
        </span>
        <span className="relative text-red-500">Rejected
          <Handle type="source" position={Position.Right} id="Rejected" className="!w-3 !h-3 !bg-red-500 !-right-[19px]" />
        </span>
      </div>
    </NodeShell>
  );
}
