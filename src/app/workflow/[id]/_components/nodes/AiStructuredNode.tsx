import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react';
import { Braces, FileSearch, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { useWorkflowStore } from '@/store/workflowStore';
import { FormattedOutput } from '@/components/FormattedOutput';

type OutputField = { id: string; name: string; type: 'text' | 'number' | 'boolean' | 'list'; description?: string };

const TYPES: OutputField['type'][] = ['text', 'number', 'boolean', 'list'];
const small =
  'bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded p-1 text-xs nodrag focus:outline-none focus:ring-1 focus:ring-purple-500';

// Asks the AI for a fixed set of typed fields. The whole object leaves on the
// "Result" handle; each field also has its own handle.
export function AiStructuredNode({ data, id, variant = 'ai' }: { data: any; id: string; variant?: 'ai' | 'extract' }) {
  const extract = variant === 'extract';
  const fields: OutputField[] = useMemo(() => (Array.isArray(data.fields) ? data.fields : []), [data.fields]);
  const updateNodeInternals = useUpdateNodeInternals();
  const executionStatus = data.executionStatus;

  useEffect(() => {
    updateNodeInternals(id);
  }, [fields, id, updateNodeInternals]);

  const update = (patch: Record<string, unknown>) => useWorkflowStore.getState().updateNodeData(id, patch);
  const setFields = (next: OutputField[]) => update({ fields: next });
  const patchField = (fieldId: string, patch: Partial<OutputField>) =>
    setFields(fields.map((field) => (field.id === fieldId ? { ...field, ...patch } : field)));

  return (
    <div className={`bg-white dark:bg-zinc-900 border-2 rounded-xl shadow-lg w-80 transition-all ${
      executionStatus === 'running'
        ? 'execution-glow border-fuchsia-300 dark:border-fuchsia-400'
        : executionStatus === 'failed'
          ? 'border-red-300 dark:border-red-700'
          : executionStatus === 'success'
            ? 'border-emerald-200 dark:border-emerald-800'
            : 'border-zinc-200 dark:border-zinc-700'
    }`}>
      <div className="bg-gradient-to-r from-fuchsia-50 to-pink-50 dark:from-fuchsia-900/20 dark:to-pink-900/20 p-3 rounded-t-xl border-b border-zinc-200 dark:border-zinc-700 flex items-center gap-2">
        {extract ? <FileSearch className="w-4 h-4 text-fuchsia-600" /> : <Braces className="w-4 h-4 text-fuchsia-600" />}
        <span className="font-semibold text-zinc-800 dark:text-zinc-200">{extract ? 'Extract from File' : 'AI Structured Output'}</span>
      </div>

      <div className="p-3 space-y-3 relative">
        <Handle type="target" position={Position.Left} id={extract ? 'File' : 'Input'} className="!w-3 !h-3 top-[30px]" />
        {extract && <p className="text-[10px] text-zinc-400">Connect a file (PDF, image or text) input to the left handle.</p>}
        <Handle type="source" position={Position.Right} id="Result" className="!w-3 !h-3 top-[30px]" />

        <div className="space-y-1">
          <label className="text-[10px] font-medium text-zinc-500 uppercase tracking-wider">Instruction</label>
          <textarea
            className={`w-full ${small} h-20`}
            placeholder={extract ? 'Optional: extra guidance, e.g. dates as YYYY-MM-DD' : 'Score this resume against the job description…'}
            value={data.instruction || ''}
            onChange={(event) => update({ instruction: event.target.value })}
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-medium text-zinc-500 uppercase tracking-wider">Output fields</label>
            <button
              className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-500 nodrag"
              title="Add field"
              onClick={() =>
                setFields([...fields, { id: crypto.randomUUID(), name: `field_${fields.length + 1}`, type: 'text', description: '' }])
              }
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          {fields.length === 0 && <p className="text-[11px] text-zinc-400">Add the fields you want back, e.g. score (number).</p>}
          {fields.map((field) => (
            <div key={field.id} className="relative rounded border border-zinc-200 dark:border-zinc-800 p-1.5 space-y-1">
              <div className="flex items-center gap-1">
                <input className={`${small} flex-1 min-w-0`} value={field.name}
                  onChange={(event) => patchField(field.id, { name: event.target.value.replace(/[^A-Za-z0-9_]/g, '_') })} />
                <select className={small} value={field.type}
                  onChange={(event) => patchField(field.id, { type: event.target.value as OutputField['type'] })}>
                  {TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                </select>
                <button className="p-0.5 text-zinc-400 hover:text-red-500 nodrag" title="Remove field"
                  onClick={() => setFields(fields.filter((item) => item.id !== field.id))}>
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
              <input className={`${small} w-full`} placeholder="What it means (helps the AI)" value={field.description ?? ''}
                onChange={(event) => patchField(field.id, { description: event.target.value })} />
              <Handle type="source" position={Position.Right} id={field.name}
                className="!w-2.5 !h-2.5 !bg-fuchsia-500 top-1/2 -right-[17px] absolute" />
            </div>
          ))}
        </div>

        <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <label className="text-[10px] font-medium text-fuchsia-600 uppercase tracking-wider">Result</label>
          <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-2 rounded text-xs min-h-[40px] max-h-40 overflow-y-auto mt-1 text-zinc-400">
            <FormattedOutput value={data.output} emptyText={executionStatus === 'running' ? 'Running...' : 'Waiting for execution...'} />
          </div>
        </div>
      </div>
    </div>
  );
}

// Extract from file: the same field list, reading a PDF, image or text file.
export function ExtractNode(props: { data: any; id: string }) {
  return <AiStructuredNode {...props} variant="extract" />;
}
