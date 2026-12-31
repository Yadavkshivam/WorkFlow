import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react';
import { Plus, GripVertical, Settings2, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import { readUpload } from '@/components/apps/upload';
import { useWorkflowStore } from '@/store/workflowStore';
import {
  INPUT_FIELD_LABELS,
  INPUT_FIELD_TYPES,
  canonicalFieldType,
  storedFieldType,
  type InputFieldType,
} from '@/modules/apps/fields';

// A field as stored on the canvas. `value` is the test value used by canvas
// runs; published apps replace it with what people type into the form.
type Field = {
  id: string;
  name: string;
  type: string;
  value: unknown;
  label?: string;
  required?: boolean;
  placeholder?: string;
  helpText?: string;
  options?: string[];
};

const small =
  'w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded p-1 text-xs nodrag focus:outline-none focus:ring-1 focus:ring-purple-500';

function TestValue({ field, onChange }: { field: Field; onChange: (value: unknown) => void }) {
  const type = canonicalFieldType(field.type);
  const text = typeof field.value === 'string' ? field.value : field.value == null ? '' : String(field.value);
  const [problem, setProblem] = useState('');

  if (type === 'image' || type === 'file') {
    const isImage = type === 'image';
    return (
      <div className="w-full relative">
        <input
          type="file"
          aria-label={`Test file for ${field.name}`}
          accept={isImage ? 'image/*' : '.pdf,application/pdf,image/*,.txt,.md,.csv,.json,text/*,application/json'}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 nodrag"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            // As in the published form: photos are made smaller, and what is too big is refused here.
            try {
              onChange(await readUpload(file, { pictureOnly: isImage }));
              setProblem('');
            } catch (error) {
              setProblem((error as Error).message);
            }
          }}
        />
        <div className="w-full bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-700 rounded p-2 text-xs text-center text-zinc-500 hover:bg-zinc-50">
          {text ? (isImage ? 'Image Uploaded ✓' : text.startsWith('data:') ? 'File attached ✓' : `File loaded ✓ (${text.length} chars)`) : isImage ? 'Upload Image' : 'Upload PDF or text file'}
        </div>
        {problem && <p role="alert" className="mt-1 text-[11px] text-red-500">{problem}</p>}
        {isImage && text.startsWith('data:image/') && (
          <Image unoptimized src={text} alt={field.name} width={320} height={64} className="mt-2 w-full h-16 object-cover rounded border border-zinc-200 dark:border-zinc-800" />
        )}
      </div>
    );
  }

  if (type === 'checkbox') {
    return (
      <label className="flex items-center gap-2 text-xs text-zinc-500 nodrag">
        <input type="checkbox" checked={field.value === true} onChange={(event) => onChange(event.target.checked)} />
        Test value
      </label>
    );
  }

  if (type === 'dropdown') {
    return (
      <select className={small} value={text} onChange={(event) => onChange(event.target.value)}>
        <option value="">Test value…</option>
        {(field.options ?? []).map((option) => (
          <option key={option} value={option}>{option}</option>
        ))}
      </select>
    );
  }

  if (type === 'number' || type === 'date') {
    return <input type={type} className={small} value={text} placeholder="Test value" onChange={(event) => onChange(event.target.value)} />;
  }

  return (
    <textarea
      className={`${small} min-h-[40px]`}
      placeholder={type === 'list' ? 'Test items, one per line' : 'Enter text...'}
      value={text}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function RequestInputsNode({ data, id }: { data: any; id: string }) {
  const fields: Field[] = useMemo(() => Array.isArray(data.fields) ? data.fields : [], [data.fields]);
  const updateNodeInternals = useUpdateNodeInternals();
  const executionStatus = data.executionStatus;
  const [openSettings, setOpenSettings] = useState<string | null>(null);

  useEffect(() => {
    updateNodeInternals(id);
  }, [fields, openSettings, id, updateNodeInternals]);

  const setFields = (next: Field[]) => useWorkflowStore.getState().updateNodeData(id, { fields: next });
  const patchField = (fieldId: string, patch: Partial<Field>) =>
    setFields(fields.map((field) => (field.id === fieldId ? { ...field, ...patch } : field)));

  const addField = (type: InputFieldType) => {
    const taken = new Set(fields.map((field) => field.name));
    let n = fields.length + 1;
    while (taken.has(`${type}_${n}`)) n += 1;
    const newField: Field = {
      id: crypto.randomUUID(),
      name: `${type}_${n}`,
      type: storedFieldType(type),
      value: type === 'checkbox' ? false : '',
      required: false,
      ...(type === 'dropdown' ? { options: ['Option 1', 'Option 2'] } : {}),
    };
    setFields([...fields, newField]);
  };

  const removeField = (fieldId: string) => setFields(fields.filter((field) => field.id !== fieldId));

  return (
    <div className={`bg-white dark:bg-zinc-900 border-2 rounded-xl shadow-lg w-80 transition-all ${
      executionStatus === 'running'
        ? 'execution-glow border-indigo-300 dark:border-indigo-400'
        : executionStatus === 'failed'
          ? 'border-red-300 dark:border-red-700'
          : executionStatus === 'success'
            ? 'border-emerald-200 dark:border-emerald-800'
            : 'border-zinc-200 dark:border-zinc-700'
    }`}>
      <div className="bg-zinc-100 dark:bg-zinc-800 p-3 rounded-t-xl border-b border-zinc-200 dark:border-zinc-700 font-semibold text-zinc-800 dark:text-zinc-200 flex items-center justify-between">
        <span>Request-Inputs</span>
        <div className="relative group">
          <button className="p-1 hover:bg-zinc-200 dark:hover:bg-zinc-700 rounded" title="Add an input field">
            <Plus className="w-4 h-4" />
          </button>
          <div className="absolute right-0 top-full mt-1 bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-md shadow-lg hidden group-hover:block w-36 z-10">
            {INPUT_FIELD_TYPES.map((type) => (
              <button
                key={type}
                onClick={() => addField(type)}
                className="w-full text-left px-3 py-1.5 text-xs font-normal hover:bg-zinc-100 dark:hover:bg-zinc-700"
              >
                {INPUT_FIELD_LABELS[type]}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="p-2 space-y-2">
        {fields.length === 0 && (
          <p className="text-xs text-zinc-400 text-center py-4">Click + to add inputs. They become the form of the published app.</p>
        )}
        {fields.map((field) => {
          const type = canonicalFieldType(field.type);
          const settingsOpen = openSettings === field.id;
          return (
            <div key={field.id} className="relative group bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-2 rounded flex flex-col gap-2">
              <div className="flex items-center gap-1.5">
                <GripVertical className="w-3 h-3 text-zinc-400 cursor-grab shrink-0" />
                <input
                  className="bg-transparent border-none text-xs font-medium w-full focus:outline-none focus:ring-1 focus:ring-purple-500 rounded nodrag"
                  value={field.name}
                  title="Variable name: {{inputs.name}} in later steps"
                  onChange={(event) => patchField(field.id, { name: event.target.value })}
                />
                <span className="shrink-0 rounded bg-zinc-200 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-500">
                  {INPUT_FIELD_LABELS[type]}
                </span>
                {field.required && <span className="text-[10px] text-pink-500" title="Required">*</span>}
                <button
                  className={`p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 nodrag ${settingsOpen ? 'text-purple-500' : 'text-zinc-400'}`}
                  onClick={() => setOpenSettings(settingsOpen ? null : field.id)}
                  title="Field settings"
                >
                  <Settings2 className="w-3 h-3" />
                </button>
                <button
                  className="p-0.5 rounded text-zinc-400 hover:text-red-500 hover:bg-zinc-200 dark:hover:bg-zinc-800 nodrag"
                  onClick={() => removeField(field.id)}
                  title="Remove field"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>

              {settingsOpen && (
                <div className="space-y-1.5 rounded border border-zinc-200 dark:border-zinc-800 p-2 text-[11px] text-zinc-500">
                  <label className="block">
                    Type
                    <select
                      className={small}
                      value={type}
                      onChange={(event) => {
                        const next = event.target.value as InputFieldType;
                        patchField(field.id, {
                          type: storedFieldType(next),
                          value: next === 'checkbox' ? false : '',
                          ...(next === 'dropdown' && !field.options?.length ? { options: ['Option 1', 'Option 2'] } : {}),
                        });
                      }}
                    >
                      {INPUT_FIELD_TYPES.map((option) => (
                        <option key={option} value={option}>{INPUT_FIELD_LABELS[option]}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    Label shown in the form
                    <input className={small} value={field.label ?? ''} placeholder={field.name}
                      onChange={(event) => patchField(field.id, { label: event.target.value })} />
                  </label>
                  {type !== 'checkbox' && type !== 'image' && type !== 'file' && type !== 'dropdown' && (
                    <label className="block">
                      Placeholder
                      <input className={small} value={field.placeholder ?? ''}
                        onChange={(event) => patchField(field.id, { placeholder: event.target.value })} />
                    </label>
                  )}
                  <label className="block">
                    Help text
                    <input className={small} value={field.helpText ?? ''}
                      onChange={(event) => patchField(field.id, { helpText: event.target.value })} />
                  </label>
                  {type === 'dropdown' && (
                    <label className="block">
                      Options (one per line)
                      <textarea
                        className={`${small} min-h-[48px]`}
                        value={(field.options ?? []).join('\n')}
                        onChange={(event) => patchField(field.id, { options: event.target.value.split('\n') })}
                      />
                    </label>
                  )}
                  {type !== 'checkbox' && (
                    <label className="flex items-center gap-2 nodrag">
                      <input type="checkbox" checked={field.required === true}
                        onChange={(event) => patchField(field.id, { required: event.target.checked })} />
                      Required
                    </label>
                  )}
                </div>
              )}

              <TestValue field={field} onChange={(value) => patchField(field.id, { value })} />

              <Handle
                type="source"
                position={Position.Right}
                id={field.name}
                className="w-3 h-3 bg-purple-500 border-2 border-white dark:border-zinc-900 top-1/2 -right-3.5 transform -translate-y-1/2 absolute"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
