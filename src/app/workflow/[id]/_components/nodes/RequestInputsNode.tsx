import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react';
import { Plus, GripVertical } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import Image from 'next/image';
import { useWorkflowStore } from '@/store/workflowStore';

type Field = {
  id: string;
  name: string;
  type: 'text_field' | 'image_field';
  value: string;
};

export function RequestInputsNode({ data, id }: { data: any; id: string }) {
  const fields: Field[] = useMemo(() => Array.isArray(data.fields) ? data.fields : [], [data.fields]);
  const updateNodeInternals = useUpdateNodeInternals();
  const executionStatus = data.executionStatus;

  useEffect(() => {
    updateNodeInternals(id);
  }, [fields, id, updateNodeInternals]);

  const addField = (type: 'text_field' | 'image_field') => {
    const newField: Field = {
      id: crypto.randomUUID(),
      name: `${type}_${fields.length + 1}`,
      type,
      value: ''
    };
    const newFields = [...fields, newField];
    useWorkflowStore.getState().updateNodeData(id, { fields: newFields });
  };

  const updateField = (fieldId: string, value: string) => {
    const newFields = fields.map(f => f.id === fieldId ? { ...f, value } : f);
    useWorkflowStore.getState().updateNodeData(id, { fields: newFields });
  };

  const renameField = (fieldId: string, name: string) => {
    const newFields = fields.map((field) => field.id === fieldId ? { ...field, name } : field);
    useWorkflowStore.getState().updateNodeData(id, { fields: newFields });
  };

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
          <button className="p-1 hover:bg-zinc-200 dark:hover:bg-zinc-700 rounded">
            <Plus className="w-4 h-4" />
          </button>
          <div className="absolute right-0 top-full mt-1 bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-md shadow-lg hidden group-hover:block w-32 z-10">
            <button onClick={() => addField('text_field')} className="w-full text-left px-3 py-2 text-xs hover:bg-zinc-100 dark:hover:bg-zinc-700">Text Field</button>
            <button onClick={() => addField('image_field')} className="w-full text-left px-3 py-2 text-xs hover:bg-zinc-100 dark:hover:bg-zinc-700">Image Field</button>
          </div>
        </div>
      </div>
      <div className="p-2 space-y-2">
        {fields.length === 0 && (
          <p className="text-xs text-zinc-400 text-center py-4">Click + to add inputs</p>
        )}
        {fields.map((field) => (
          <div key={field.id} className="relative group bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-2 rounded flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <GripVertical className="w-3 h-3 text-zinc-400 cursor-grab" />
              <input 
                className="bg-transparent border-none text-xs font-medium w-full focus:outline-none focus:ring-1 focus:ring-purple-500 rounded"
                value={field.name}
                onChange={(event) => renameField(field.id, event.target.value)}
              />
            </div>
            {field.type === 'text_field' ? (
              <textarea 
                className="w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded p-1 text-xs min-h-[40px] nodrag"
                placeholder="Enter text..."
                value={field.value}
                onChange={(e) => updateField(field.id, e.target.value)}
              />
            ) : (
              <div className="w-full relative">
                <input 
                  type="file"
                  accept="image/*"
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 nodrag"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      const reader = new FileReader();
                      reader.onload = (event) => {
                        if (event.target?.result) {
                          updateField(field.id, event.target.result.toString());
                        }
                      };
                      reader.readAsDataURL(file);
                    }
                  }}
                />
                <div className="w-full bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-700 rounded p-2 text-xs text-center text-zinc-500 hover:bg-zinc-50">
                  {field.value ? "Image Uploaded ✓" : "Upload Image"}
                </div>
                {field.value && (
                  <Image unoptimized src={field.value} alt={field.name} width={320} height={64} className="mt-2 w-full h-16 object-cover rounded border border-zinc-200 dark:border-zinc-800" />
                )}
              </div>
            )}
            <Handle
              type="source"
              position={Position.Right}
              id={field.name}
              className="w-3 h-3 bg-purple-500 border-2 border-white dark:border-zinc-900 top-1/2 -right-3.5 transform -translate-y-1/2 absolute"
            />
          </div>
        ))}
      </div>
    </div>
  );
}
