// LLM text step (Groq): prompt + connected context and images.
import type { Edge, Node } from '@xyflow/react';
import { executeGroq } from '../../groq';
import { registerNodeExecutor } from '../registry';
import { meteredAiCall } from '../ai-metering';
import { canonicalNodeType, flattenInputValues, getIncomingInputs } from '../graph';
import { contextValue, interpolate, templateValuesFor } from '../values';
import type { RuntimeOutput, VariableScope } from '../types';

export function buildGroqPayload(node: Node, edges: Edge[], outputs: Map<string, RuntimeOutput>, scope?: VariableScope) {
  const type = canonicalNodeType(node.type);
  const { inputs, valuesBySourceHandle } = getIncomingInputs(node, edges, outputs);
  if (type !== 'groqNode') {
    throw new Error(`Unsupported Groq payload node type: ${node.type}`);
  }

  const connectedPrompt = flattenInputValues(inputs.Prompt).find((value): value is string => typeof value === 'string');
  const manualPrompt = String(node.data?.prompt || 'Summarize the inputs.');
  const connectedSystemPrompt = flattenInputValues(inputs['System Prompt']).find(
    (value): value is string => typeof value === 'string'
  );
  const systemPrompt = String(connectedSystemPrompt ?? node.data?.systemPrompt ?? '');
  const templateValues = templateValuesFor(valuesBySourceHandle, inputs, scope);
  const prompt = typeof connectedPrompt === 'string' && !manualPrompt.includes('{{')
    ? connectedPrompt
    : interpolate(manualPrompt, templateValues);

  const visionImages = Object.values(inputs).flatMap(flattenInputValues).filter(
    (value): value is string => typeof value === 'string' && value.startsWith('data:image/')
  );

  const contextLines = Object.entries(inputs)
    .flatMap(([key, value]) =>
      flattenInputValues(value)
        .map(contextValue)
        .filter((item): item is string => item !== null)
        .map((item) => `${key}: ${item}`)
    );

  const finalPrompt = [
    systemPrompt ? `System: ${systemPrompt}` : '',
    `Instruction: ${prompt}`,
    contextLines.length > 0 ? `Context:\n${contextLines.join('\n')}` : '',
  ].filter(Boolean).join('\n\n');

  return {
    prompt: finalPrompt,
    systemPrompt,
    visionImages,
  };
}

registerNodeExecutor('groqNode', async ({ node, edges, outputs, scope, runtime }) => {
  const payload = buildGroqPayload(node, edges, outputs, scope);
  // Counted as an AI action; Groq tokens are left out of the Anthropic-priced cost.
  const response = await meteredAiCall(runtime, async () => ({ value: await executeGroq(payload.prompt, payload.visionImages) }));
  return { output: response, Response: response, result: response };
});
