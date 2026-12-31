import { registerNodeExecutor } from '../registry';
import { firstInput } from '../values';
import { dataText } from '../../node-data';
import { cut } from '@/lib/text';

// Human review is handled by runGraph: the run pauses until a person decides.
registerNodeExecutor('humanReviewNode', () => {
  throw new Error('Human review steps can only run as part of a full run.');
});

// Save record: keeps the connected value in the workflow's record store.
registerNodeExecutor('saveRecordNode', async ({ node, inputs, runtime }) => {
  const value = firstInput(inputs);
  if (value === undefined) throw new Error('Save record needs a value: connect a step to its Input.');
  const record = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : { value };
  if (runtime?.mode === 'test' || !runtime?.workspaceId || !runtime.workflowId) {
    return { output: record, result: record, Response: record, recordId: null };
  }
  const { saveAppRecord } = await import('@/modules/apps/records');
  const recordId = await saveAppRecord({
    workspaceId: runtime.workspaceId,
    workflowId: runtime.workflowId,
    runId: runtime.runId ?? null,
    nodeId: node.id,
    collection: cut(dataText(node.data, 'collection', 'records'), 60),
    data: record,
  });
  return { output: record, result: record, Response: record, recordId };
});
