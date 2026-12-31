// Form inputs, the final response, and text templates.
import { registerNodeExecutor } from '../registry';
import { getIncomingInputs } from '../graph';
import { fieldsFromRequestNode, interpolate, templateValuesFor } from '../values';
import { dataText } from '../../node-data';

registerNodeExecutor('requestInputs', ({ node }) => fieldsFromRequestNode(node.data));

registerNodeExecutor('responseNode', ({ inputs }) => {
  const result =
    inputs.result ??
    inputs.Response ??
    inputs.output ??
    Object.values(inputs).at(-1) ??
    'No input received';
  return { output: result, result, Response: result };
});

// Template: fills {{references}} in a text with connected values and form inputs.
registerNodeExecutor('templateNode', ({ node, edges, outputs, inputs, scope }) => {
  const { valuesBySourceHandle } = getIncomingInputs(node, edges, outputs);
  const text = interpolate(dataText(node.data, 'template'), templateValuesFor(valuesBySourceHandle, inputs, scope));
  return { output: text, Text: text, Response: text, result: text };
});
