import { z } from 'zod';
import { cut } from '@/lib/text';

// Checks on a test case's result. Shared by the Tests tab (client) and the server.

export const EXPECTATION_OPERATORS = ['not_empty', 'equals', 'contains', 'gte', 'lte'] as const;
export const EXPECTATION_LABELS: Record<(typeof EXPECTATION_OPERATORS)[number], string> = {
  not_empty: 'is not empty',
  equals: 'equals',
  contains: 'contains',
  gte: 'is at least',
  lte: 'is at most',
};

export const expectationSchema = z.object({
  path: z.string().trim().max(200).default(''), // "" = the whole result; "score" or "a.b" for a field
  operator: z.enum(EXPECTATION_OPERATORS),
  value: z.string().max(2_000).optional().default(''),
});

export type Expectation = z.infer<typeof expectationSchema>;
export type CheckResult = { expectation: Expectation; passed: boolean; actual: string };

function at(value: unknown, path: string): unknown {
  let current = value;
  for (const part of path.split('.')) {
    if (current == null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part.trim()];
  }
  return current;
}

function text(value: unknown) {
  if (value == null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function checkExpectation(result: unknown, expectation: Expectation): CheckResult {
  const actualValue = expectation.path ? at(result, expectation.path) : result;
  const actual = text(actualValue);
  let passed: boolean;
  switch (expectation.operator) {
    case 'not_empty':
      passed = Array.isArray(actualValue) ? actualValue.length > 0 : actual.trim() !== '';
      break;
    case 'equals':
      passed = actual.trim().toLowerCase() === expectation.value.trim().toLowerCase();
      break;
    case 'contains':
      passed = actual.toLowerCase().includes(expectation.value.toLowerCase());
      break;
    case 'gte':
    case 'lte': {
      const a = Number(actualValue);
      const b = Number(expectation.value);
      passed = Number.isFinite(a) && Number.isFinite(b) && (expectation.operator === 'gte' ? a >= b : a <= b);
      break;
    }
  }
  return { expectation, passed, actual: cut(actual, 300) };
}

export function checkAll(result: unknown, expectations: Expectation[]) {
  const checks = expectations.map((expectation) => checkExpectation(result, expectation));
  return { passed: checks.every((check) => check.passed), checks };
}
