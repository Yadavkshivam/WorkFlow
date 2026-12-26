import { Handle, Position, type NodeProps } from '@xyflow/react';
import { UserPlus } from 'lucide-react';
import { NodeShell } from './NodeShell';

// Create lead: adds the connected object to the Leads pipeline (deduplicated
// by email), e.g. after an AI step that reads a contact form or an email.
export function CreateLeadNode({ data }: NodeProps) {
  return (
    <NodeShell data={data} title="Create Lead" icon={<UserPlus className="w-4 h-4 text-emerald-600" />} accent="bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-900/20 dark:to-teal-900/20">
      <Handle type="target" position={Position.Left} id="Input" className="!w-3 !h-3 top-[30px]" />
      <Handle type="source" position={Position.Right} id="Lead" className="!w-3 !h-3 top-[30px]" />
      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
        Connect an object with <code>name</code> (required) and optionally <code>email</code>, <code>company</code>, <code>phone</code>, <code>message</code>.
      </p>
      <p className="text-[10px] text-zinc-400">Same email merges into the existing lead. Test runs don&apos;t create leads.</p>
    </NodeShell>
  );
}
