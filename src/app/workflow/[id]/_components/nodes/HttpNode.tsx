import { Handle, Position } from '@xyflow/react';
import { Globe } from 'lucide-react';
import { useWorkflowStore } from '@/store/workflowStore';
import { NodeShell, nodeInput, nodeLabel } from './NodeShell';

// HTTP request to an outside API. URL, headers and body accept {{references}}.
export function HttpNode({ data, id }: { data: any; id: string }) {
  const update = (patch: Record<string, unknown>) => useWorkflowStore.getState().updateNodeData(id, patch);
  const method = data.method ?? 'GET';
  return (
    <NodeShell data={data} title="HTTP Request" icon={<Globe className="w-4 h-4 text-teal-600" />} accent="bg-gradient-to-r from-teal-50 to-emerald-50 dark:from-teal-900/20 dark:to-emerald-900/20" width="w-80">
      <Handle type="target" position={Position.Left} id="Input" className="!w-3 !h-3 top-[30px]" />
      <Handle type="source" position={Position.Right} id="Response" className="!w-3 !h-3 top-[30px]" />
      <div className="flex gap-1">
        <select className={`${nodeInput} !w-24`} value={method} onChange={(event) => update({ method: event.target.value })}>
          {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((option) => <option key={option}>{option}</option>)}
        </select>
        <input className={nodeInput} placeholder="https://api.example.com/items/{{inputs.id}}" value={data.url ?? ''}
          onChange={(event) => update({ url: event.target.value })} />
      </div>
      <div className="space-y-1">
        <label className={nodeLabel}>Headers (Name: value per line)</label>
        <textarea className={`${nodeInput} h-12 font-mono`} placeholder="Authorization: Bearer ..." value={data.headers ?? ''}
          onChange={(event) => update({ headers: event.target.value })} />
      </div>
      {method !== 'GET' && method !== 'DELETE' && (
        <div className="space-y-1">
          <label className={nodeLabel}>Body</label>
          <textarea className={`${nodeInput} h-16 font-mono`} placeholder={'{"text": "{{Response}}"}'} value={data.body ?? ''}
            onChange={(event) => update({ body: event.target.value })} />
        </div>
      )}
      <p className="text-[10px] text-zinc-400">Private and local addresses are blocked. Test runs skip non-GET calls.</p>
    </NodeShell>
  );
}
