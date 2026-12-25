import { registerNodeExecutor } from '../registry';
import { firstInput } from '../values';
import { asRecord } from '../../node-data';

// Create lead: files the connected object ({name, email, company, phone,
// message}) as a lead in this workspace's pipeline. Duplicates (same email)
// merge into the existing lead, exactly like the lead form and webhook.
registerNodeExecutor('createLeadNode', async ({ inputs, runtime }) => {
  const value = asRecord(firstInput(inputs));
  const text = (key: string) => (typeof value[key] === 'string' || typeof value[key] === 'number' ? String(value[key]).trim() : '');
  const lead = { name: text('name'), email: text('email') || null, company: text('company') || null, phone: text('phone') || null, message: text('message') || null };
  if (!lead.name) throw new Error('Create lead needs a name: connect an object with at least a "name" field.');

  if (runtime?.mode === 'test' || !runtime?.workspaceId) {
    return { output: lead, result: lead, Lead: lead, leadId: null, created: false };
  }
  const { leadInputSchema } = await import('@/modules/leads/schemas');
  const parsed = leadInputSchema.safeParse(lead);
  if (!parsed.success) throw new Error(`Create lead: ${parsed.error.issues[0]?.message ?? 'invalid lead'}`);
  const { createLead } = await import('@/modules/leads/intake');
  const { lead: saved, created } = await createLead(runtime.workspaceId, parsed.data, { source: 'workflow' });
  const summary = { id: saved.id, name: saved.name, email: saved.email, company: saved.company, stage: saved.stage };
  return { output: summary, result: summary, Lead: summary, leadId: saved.id, created };
});
