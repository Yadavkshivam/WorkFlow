'use client';

import { Plus } from 'lucide-react';
import { useWorkflowStore } from '@/store/workflowStore';

type MenuItem = {
  type: string;
  label: string;
  hover: string; // Tailwind hover colours for the row
  position: { x: number; y: number };
  data: () => Record<string, unknown>;
};

const field = (name: string) => ({ id: crypto.randomUUID(), name, type: 'text', description: '' });
const platformHover = 'hover:bg-purple-50 dark:hover:bg-purple-900/20 hover:text-purple-700';

// Every step the Add Node menu offers, in menu order.
export const ADD_NODE_ITEMS: MenuItem[] = [
  { type: 'groqNode', label: 'Groq Llama 3', hover: 'hover:bg-orange-50 dark:hover:bg-orange-900/20 hover:text-orange-700', position: { x: 400, y: 100 }, data: () => ({}) },
  { type: 'cropImageNode', label: 'Crop Image', hover: 'hover:bg-pink-50 dark:hover:bg-pink-900/20 hover:text-pink-700', position: { x: 400, y: 400 }, data: () => ({}) },
  { type: 'aiStructuredNode', label: 'AI Structured Output', hover: 'hover:bg-fuchsia-50 dark:hover:bg-fuchsia-900/20 hover:text-fuchsia-700', position: { x: 400, y: 250 }, data: () => ({ instruction: '', fields: [field('summary')] }) },
  { type: 'templateNode', label: 'Template', hover: 'hover:bg-sky-50 dark:hover:bg-sky-900/20 hover:text-sky-700', position: { x: 400, y: 550 }, data: () => ({ template: '' }) },
  { type: 'extractNode', label: 'Extract from File', hover: platformHover, position: { x: 700, y: 100 }, data: () => ({ instruction: '', fields: [field('title')] }) },
  { type: 'calculateNode', label: 'Calculate', hover: platformHover, position: { x: 700, y: 160 }, data: () => ({ calculations: [{ id: crypto.randomUUID(), name: 'total', formula: '', description: '' }] }) },
  { type: 'conditionNode', label: 'Condition', hover: platformHover, position: { x: 700, y: 220 }, data: () => ({ left: '', operator: 'equals', right: '' }) },
  { type: 'httpNode', label: 'HTTP Request', hover: platformHover, position: { x: 700, y: 340 }, data: () => ({ method: 'GET', url: '', headers: '', body: '' }) },
  { type: 'humanReviewNode', label: 'Human Review', hover: platformHover, position: { x: 700, y: 460 }, data: () => ({ title: 'Review this step', instructions: '' }) },
  { type: 'saveRecordNode', label: 'Save Record', hover: platformHover, position: { x: 700, y: 580 }, data: () => ({ collection: 'records' }) },
  { type: 'createLeadNode', label: 'Create Lead', hover: platformHover, position: { x: 700, y: 640 }, data: () => ({}) },
];

export function AddNodeMenu() {
  const addNode = (item: MenuItem) =>
    useWorkflowStore.getState().addNode({ id: crypto.randomUUID(), type: item.type, position: item.position, data: item.data() });

  return (
    <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-2 rounded-full shadow-lg flex items-center justify-center relative">
      <button aria-label="Add node" className="peer bg-purple-600 hover:bg-purple-700 text-white rounded-full p-3 transition-colors flex items-center justify-center shadow-md relative z-20">
        <Plus className="w-6 h-6" />
      </button>
      <div className="absolute bottom-full mb-2 opacity-0 invisible peer-hover:opacity-100 peer-hover:visible peer-focus:opacity-100 peer-focus:visible hover:opacity-100 hover:visible focus-within:opacity-100 focus-within:visible transition-all duration-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-xl w-48 overflow-hidden z-10">
        <div className="p-2 border-b border-zinc-100 dark:border-zinc-800 text-[10px] font-semibold text-zinc-400 uppercase tracking-wider">Add Node</div>
        <div className="p-1 space-y-1">
          {ADD_NODE_ITEMS.map((item) => (
            <button key={item.type} onClick={() => addNode(item)} className={`w-full text-left px-3 py-2 text-sm rounded-md transition-colors ${item.hover}`}>
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
