import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react';
import { Calculator, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { useWorkflowStore } from '@/store/workflowStore';
import { FUNCTION_NAMES, MAX_CALCULATIONS, MAX_FORMULA_LENGTH } from '@/lib/calculate';
import { calculateNodeProblems } from '@/lib/calculate/graph';
import { NodeShell, nodeInput, nodeLabel } from './NodeShell';

type Row = { id: string; name: string; formula: string; description?: string };

// Calculate: named formulas, worked out exactly and in order. Everything leaves
// on "Result"; each calculation also has its own handle.
export function CalculateNode({ data, id }: { data: any; id: string }) {
  const rows: Row[] = useMemo(
    () => (Array.isArray(data.calculations) ? data.calculations : []).map((row: Partial<Row>, index: number) => ({ name: '', formula: '', ...row, id: String(row?.id ?? `c${index + 1}`) })),
    [data.calculations]
  );
  const updateNodeInternals = useUpdateNodeInternals();
  useEffect(() => {
    updateNodeInternals(id);
  }, [rows, id, updateNodeInternals]);

  // As text, so typing elsewhere on the canvas does not draw this node again.
  const problems = useWorkflowStore((state) => {
    const node = state.nodes.find((item) => item.id === id);
    return node ? calculateNodeProblems(node, state.nodes, state.edges).join('\n') : '';
  });
  const untouched = rows.every((row) => !row.formula.trim());

  const setRows = (next: Row[]) => useWorkflowStore.getState().updateNodeData(id, { calculations: next });
  const patch = (rowId: string, change: Partial<Row>) => setRows(rows.map((row) => (row.id === rowId ? { ...row, ...change } : row)));

  return (
    <NodeShell data={data} title="Calculate" width="w-80" icon={<Calculator className="w-4 h-4 text-teal-600" />} accent="bg-gradient-to-r from-teal-50 to-emerald-50 dark:from-teal-900/20 dark:to-emerald-900/20">
      <Handle type="target" position={Position.Left} id="Input" className="!w-3 !h-3 top-[30px]" />
      <Handle type="source" position={Position.Right} id="Result" className="!w-3 !h-3 top-[30px]" />
      <div className="flex items-center justify-between">
        <span className={nodeLabel}>Calculations, in order</span>
        <button
          className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-500 nodrag disabled:opacity-40"
          title="Add calculation"
          aria-label="Add calculation"
          disabled={rows.length >= MAX_CALCULATIONS}
          onClick={() => setRows([...rows, { id: crypto.randomUUID(), name: `result_${rows.length + 1}`, formula: '', description: '' }])}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
      {rows.map((row) => (
        <div key={row.id} className="relative rounded border border-zinc-200 dark:border-zinc-800 p-1.5 space-y-1">
          <div className="flex items-center gap-1">
            <input className={nodeInput} aria-label="Name" placeholder="total" value={row.name}
              onChange={(event) => patch(row.id, { name: event.target.value.replace(/[^A-Za-z0-9_]/g, '_') })} />
            <button className="p-0.5 text-zinc-400 hover:text-red-500 nodrag" title="Remove calculation" aria-label="Remove calculation"
              onClick={() => setRows(rows.filter((item) => item.id !== row.id))}>
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
          <textarea className={`${nodeInput} font-mono h-12`} aria-label="Formula" placeholder="sum(numbers) - inputs.rent" maxLength={MAX_FORMULA_LENGTH} value={row.formula}
            onChange={(event) => patch(row.id, { formula: event.target.value })} />
          <input className={nodeInput} aria-label="What it means" placeholder="What it means (optional)" value={row.description ?? ''}
            onChange={(event) => patch(row.id, { description: event.target.value })} />
          {row.name && (
            <Handle type="source" position={Position.Right} id={row.name} className="!w-2.5 !h-2.5 !bg-teal-500 top-1/2 -right-[17px] absolute" />
          )}
        </div>
      ))}
      {problems && !untouched && <p role="status" className="text-[11px] text-amber-600 whitespace-pre-line break-words">{problems}</p>}
      <p className="text-[10px] text-zinc-400">
        Use fields of the connected step by name and form fields as inputs.name, with + - * / %, brackets, comparisons and {FUNCTION_NAMES.join(', ')}. 18% is a percentage; 10 % 3 is what is left over.
      </p>
    </NodeShell>
  );
}
