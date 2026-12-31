import { CalculationError } from './fraction';
import { evaluate, parseFormula, plainValue, renameInFormula, Work, type Formula, type Lookup, type Value } from './formula';
import { asRecord } from '@/lib/execution/node-data';

// The Calculate step: named formulas worked out in order. Used by the engine,
// the check before publishing and the canvas.

export { CalculationError } from './fraction';
export { FUNCTION_NAMES, MAX_FORMULA_LENGTH, parseFormula, renameInFormula } from './formula';

export type Calculation = { name: string; formula: string; description?: string };

export const MAX_CALCULATIONS = 20;

// Names that already mean something on a step's output or in a formula.
const RESERVED = new Set(['output', 'result', 'response', 'text', 'inputs', 'input', 'prompt', 'image', 'res_1', 'and', 'or', 'not', 'true', 'false']);
export const isReservedName = (name: string) => RESERVED.has(name.toLowerCase()) || name.startsWith('__');
const VALID_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,59}$/;

/** The calculations on a node, whatever was saved there. */
export function calculationsFromData(data: unknown): Calculation[] {
  const list = asRecord(data).calculations;
  if (!Array.isArray(list)) return [];
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  return list.filter((item) => item && typeof item === 'object').map((item) => ({ name: text(item.name), formula: text(item.formula), description: text(item.description) }));
}

function nameProblem({ name }: Calculation, earlier: Set<string>) {
  if (!name) return 'Give every calculation a name.';
  if (isReservedName(name)) return `“${name}” can't be the name of a calculation. Choose another one, for example ${name.replace(/^_+/, '') || 'my'}_value.`;
  if (!VALID_NAME.test(name)) return `“${name}” can't be a name. Use letters, numbers and _, starting with a letter.`;
  if (earlier.has(name)) return `Two calculations are called “${name}”.`;
  return null;
}

const about = (name: string, message: string) => `“${name || '?'}”: ${message}`;

/** What a formula may use. `null` when that is only known while running. */
export type KnownNames = { connected: Set<string> | null; inputs: Set<string> | null };

/** Everything that would stop these calculations, found without running them. */
export function calculationProblems(calculations: Calculation[], known: KnownNames = { connected: null, inputs: null }): string[] {
  if (calculations.length === 0) return ['Add at least one calculation.'];
  if (calculations.length > MAX_CALCULATIONS) return [`Use at most ${MAX_CALCULATIONS} calculations in one step.`];
  const problems: string[] = [];
  const earlier = new Set<string>();
  const all = new Set(calculations.map((item) => item.name));

  for (const calculation of calculations) {
    const wrongName = nameProblem(calculation, earlier);
    if (wrongName) problems.push(wrongName);
    let formula: Formula | null = null;
    try {
      formula = parseFormula(calculation.formula);
    } catch (error) {
      if (!(error instanceof CalculationError)) throw error;
      problems.push(about(calculation.name, error.message));
    }
    for (const { path, text } of formula?.names ?? []) {
      const [head, next] = path;
      if (earlier.has(head)) {
        if (path.length > 1) problems.push(about(calculation.name, `“${head}” is a number, so “${text}” can't be used.`));
        continue;
      }
      if (head === 'inputs') {
        if (!next) problems.push(about(calculation.name, 'Say which form field you mean, for example inputs.amount.'));
        else if (known.inputs && !known.inputs.has(next)) problems.push(about(calculation.name, `the form has no field “${next}”.`));
        continue;
      }
      if (!known.connected || known.connected.has(head)) continue;
      if (head === 'Input' || head === 'Result') {
        if (!next || known.connected.has(next)) continue;
      } else if (known.inputs?.has(head)) continue;
      if (all.has(head)) problems.push(about(calculation.name, `“${head}” is worked out later. Move it above this one.`));
      else problems.push(about(calculation.name, unknown(next && (head === 'Input' || head === 'Result') ? next : head, [...known.connected, ...earlier], known.inputs)));
    }
    earlier.add(calculation.name);
  }
  return [...new Set(problems)];
}

function unknown(name: string, usable: Iterable<string>, inputs: Iterable<string> | null) {
  const options = [...new Set([...usable, ...[...(inputs ?? [])].map((input) => `inputs.${input}`)])].slice(0, 12);
  return `there is nothing called “${name}” here.${options.length ? ` You can use: ${options.join(', ')}.` : ' Connect a step or a form field first.'}`;
}

export type Sources = {
  /** Values on the step's input. An object brings its fields; anything else goes by the name it was connected from. */
  connected: { name: string; value: unknown }[];
  inputs: Record<string, unknown>;
};

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isFile = (value: unknown) => typeof value === 'string' && value.startsWith('data:');
const own = (value: unknown, key: string) => (isObject(value) && Object.prototype.hasOwnProperty.call(value, key) ? { found: value[key] } : null);

/**
 * Works everything out. Returns the results alone and together with the values
 * they were worked out from, so a person can check them.
 */
export function calculate(calculations: Calculation[], { connected, inputs }: Sources) {
  const problems = calculationProblems(calculations);
  if (problems.length) throw new CalculationError(problems[0]);

  const fields = new Map<string, unknown>();
  const twice = new Set<string>();
  const give = (name: string, value: unknown) => {
    if (fields.has(name) && JSON.stringify(fields.get(name)) !== JSON.stringify(value)) twice.add(name);
    fields.set(name, value);
  };
  for (const { name, value } of connected) {
    if (isObject(value)) for (const [key, item] of Object.entries(value)) give(key, item);
    else give(name, value);
  }

  const done = new Map<string, Value>();
  const walk = (start: unknown, path: string[], text: string): Value => {
    let value = start;
    for (const part of path) {
      const next = own(value, part);
      if (!next) throw new CalculationError(`“${text}” is not in the data.`);
      value = next.found;
    }
    return { kind: 'given', value, name: text };
  };
  const lookup: Lookup = (path, text) => {
    const [head, ...rest] = path;
    const earlier = done.get(head);
    if (earlier && rest.length === 0) return earlier;
    const field = (name: string, further: string[]) => {
      if (twice.has(name)) throw new CalculationError(`“${name}” comes from two connected steps with different values. Rename one of them.`);
      return walk(fields.get(name), further, text);
    };
    if (fields.has(head)) return field(head, rest);
    if (head === 'inputs' && rest.length) return walk(inputs, rest, text);
    if (head === 'Input' || head === 'Result') {
      if (rest.length && fields.has(rest[0])) return field(rest[0], rest.slice(1));
      if (!rest.length && connected.length === 1 && !isObject(connected[0].value)) return walk(connected[0].value, [], text);
    }
    if (own(inputs, head)) return walk(inputs, path, text);
    throw new CalculationError(unknown(rest.length && (head === 'Input' || head === 'Result') ? rest[0] : head, [...fields.keys(), ...done.keys()], Object.keys(inputs)));
  };

  const work = new Work();
  const results: [string, unknown][] = [];
  for (const { name, formula } of calculations) {
    try {
      const value = evaluate(parseFormula(formula).root, lookup, work);
      results.push([name, plainValue(value, work)]);
      done.set(name, value);
    } catch (error) {
      if (error instanceof CalculationError) throw new CalculationError(about(name, error.message));
      throw error;
    }
  }
  // fromEntries makes own properties, also for a field called __proto__.
  const shown = [...fields].filter(([, value]) => !isFile(value));
  return { results: Object.fromEntries(results), all: Object.fromEntries([...shown, ...results]) };
}

/** Gives names from the AI a usable form, in the formulas too. */
export function tidyCalculations(calculations: Calculation[], clean: (name: string) => string): Calculation[] {
  const renamed = new Map<string, string>();
  return calculations.map(({ name, formula, description }) => {
    const cleaned = clean(name);
    const usable = isReservedName(cleaned) ? `${cleaned.replace(/^_+/, '')}_value` : cleaned;
    const next = { name: usable, formula: renameInFormula(formula, renamed), description };
    if (usable !== name) renamed.set(name, usable);
    return next;
  });
}
