import { Handle, Position } from '@xyflow/react';
import { GitBranch } from 'lucide-react';
import { useWorkflowStore } from '@/store/workflowStore';
import { NodeShell, nodeInput, nodeLabel } from './NodeShell';

const OPERATORS: [string, string][] = [
  ['equals', 'equals'],
  ['not_equals', 'does not equal'],
  ['contains', 'contains'],
  ['not_contains', 'does not contain'],
  ['greater_than', 'is greater than'],
  ['less_than', 'is less than'],
  ['is_empty', 'is empty'],
  ['is_not_empty', 'is not empty'],
  ['is_true', 'is true'],
];

// Condition: continues on True or False only. Steps on the other branch are skipped.
export function ConditionNode({ data, id }: { data: any; id: string }) {
  const update = (patch: Record<string, unknown>) => useWorkflowStore.getState().updateNodeData(id, patch);
  const operator = data.operator ?? 'equals';
  const needsRight = !['is_empty', 'is_not_empty', 'is_true'].includes(operator);
  return (
    <NodeShell data={data} title="Condition" icon={<GitBranch className="w-4 h-4 text-amber-600" />} accent="bg-gradient-to-r from-amber-50 to-yellow-50 dark:from-amber-900/20 dark:to-yellow-900/20">
      <Handle type="target" position={Position.Left} id="Input" className="!w-3 !h-3 top-[30px]" />
      <div className="space-y-1">
        <label className={nodeLabel}>Value</label>
        <input className={nodeInput} placeholder="{{Result.urgency}} (empty = the connected Input)" value={data.left ?? ''}
          onChange={(event) => update({ left: event.target.value })} />
      </div>
      <select className={nodeInput} value={operator} onChange={(event) => update({ operator: event.target.value })}>
        {OPERATORS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      {needsRight && (
        <input className={nodeInput} placeholder="Compare with, e.g. 4" value={data.right ?? ''}
          onChange={(event) => update({ right: event.target.value })} />
      )}
      <div className="flex flex-col items-end gap-3 pr-1 text-[11px] font-semibold">
        <span className="relative text-emerald-600">True
          <Handle type="source" position={Position.Right} id="True" className="!w-3 !h-3 !bg-emerald-500 !-right-[19px]" />
        </span>
        <span className="relative text-red-500">False
          <Handle type="source" position={Position.Right} id="False" className="!w-3 !h-3 !bg-red-500 !-right-[19px]" />
        </span>
      </div>
    </NodeShell>
  );
}
