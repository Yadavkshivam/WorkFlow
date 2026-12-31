// Calculate: exact arithmetic in code, with formulas over the connected values
// and the form (see src/lib/calculate).
import { calculate, calculationsFromData } from '@/lib/calculate';
import { registerNodeExecutor } from '../registry';
import { incomingValues } from '../graph';

// The object on "Result" holds the connected fields and the results, so a
// person sees the numbers next to what was made of them. Each result also has a
// handle of its own name.
registerNodeExecutor('calculateNode', ({ node, edges, outputs, scope }) => {
  const connected = incomingValues(node, edges, outputs).map(({ sourceHandle, value }) => ({ name: sourceHandle, value }));
  const { results, all } = calculate(calculationsFromData(node.data), { connected, inputs: scope?.inputs ?? {} });
  return { ...results, output: all, Result: all, result: all, Response: all };
});
