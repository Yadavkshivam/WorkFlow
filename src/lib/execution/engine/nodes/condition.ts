// Condition: compare a value and continue on the True or False branch.
import { registerNodeExecutor } from '../registry';
import { getIncomingInputs } from '../graph';
import { firstInput, interpolate, resolveReference, templateValuesFor } from '../values';

export const CONDITION_OPERATORS = [
  'equals',
  'not_equals',
  'contains',
  'not_contains',
  'greater_than',
  'less_than',
  'is_empty',
  'is_not_empty',
  'is_true',
] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

function asComparable(value: unknown) {
  if (typeof value === 'string') return value.trim();
  if (value == null) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export function evaluateCondition(left: unknown, operator: string, right: unknown): boolean {
  const a = asComparable(left);
  const b = asComparable(right);
  switch (operator as ConditionOperator) {
    case 'equals':
      return a.toLowerCase() === b.toLowerCase();
    case 'not_equals':
      return a.toLowerCase() !== b.toLowerCase();
    case 'contains':
      return Array.isArray(left) ? left.map(asComparable).some((item) => item.toLowerCase() === b.toLowerCase()) : a.toLowerCase().includes(b.toLowerCase());
    case 'not_contains':
      return !evaluateCondition(left, 'contains', right);
    case 'greater_than':
    case 'less_than': {
      const x = Number(a);
      const y = Number(b);
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Condition needs two numbers to compare; got "${a}" and "${b}".`);
      return operator === 'greater_than' ? x > y : x < y;
    }
    case 'is_empty':
      return Array.isArray(left) ? left.length === 0 : a === '' || a === 'null';
    case 'is_not_empty':
      return !evaluateCondition(left, 'is_empty', right);
    case 'is_true':
      return left === true || ['true', 'yes', '1'].includes(a.toLowerCase());
    default:
      throw new Error(`Unknown condition operator "${operator}".`);
  }
}

// Condition: compares a value and continues on the True or False handle only.
// The connected Input value passes through unchanged.
registerNodeExecutor('conditionNode', ({ node, edges, outputs, inputs, scope }) => {
  const data = (node.data ?? {}) as Record<string, unknown>;
  const { valuesBySourceHandle } = getIncomingInputs(node, edges, outputs);
  const values = templateValuesFor(valuesBySourceHandle, inputs, scope);
  const passthrough = firstInput(inputs);
  const leftTemplate = String(data.left ?? '').trim();
  // A bare {{reference}} keeps its type (numbers, lists); other text is interpolated.
  const bare = leftTemplate.match(/^\{\{\s*([^}]+?)\s*\}\}$/);
  const left = leftTemplate === '' ? passthrough : bare ? resolveReference(values, bare[1]) : interpolate(leftTemplate, values);
  const right = interpolate(String(data.right ?? ''), values);
  const matched = evaluateCondition(left, String(data.operator ?? 'equals'), right);
  const branch = matched ? 'True' : 'False';
  return { __branch: branch, [branch]: passthrough, output: passthrough, result: passthrough, Response: passthrough, matched };
});
