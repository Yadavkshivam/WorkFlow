import { CalculationError, absolute, add, compare, divide, fromDigits, isWhole, multiply, negate, remainder, round, subtract, toPlain, type Num } from './fraction';
import { MAX_ITEMS, percentOf, readItems, readNumber, toPlainCharacters } from './read-number';

// The formula language of the Calculate step, for example
//   sum(numbers) - inputs.rent * 18%
// It has its own small parser and evaluator: a formula can only name values it
// is given and use the operators and functions below. Nothing is ever run as code.

export const MAX_FORMULA_LENGTH = 500;
const MAX_TOKENS = 300;
const MAX_DEPTH = 30;

// ── Parts of a formula ─────────────────────────────────────────────────────

type Token =
  | { type: 'number'; value: string; at: number; end: number }
  | { type: 'name'; path: string[]; text: string; at: number; end: number }
  | { type: 'symbol'; value: string; at: number; end: number };

const NUMBER = /(?:\p{Nd}+(?:\.\p{Nd}+)?|\.\p{Nd}+)/uy;
const NAME = /[\p{L}_][\p{L}\p{M}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{M}\p{N}_]*)*/uy;
const REFERENCE = /\{\{\s*([^{}]+?)\s*\}\}/uy; // {{inputs.opening balance}}, as in other steps
const SYMBOL = /<=|>=|==|!=|<>|[-+*/%(),<>=×÷−–≤≥≠]/uy;
const SAME: Record<string, string> = { '×': '*', '÷': '/', '−': '-', '–': '-', '≤': '<=', '≥': '>=', '≠': '!=', '<>': '!=', '==': '=' };

function tokenize(formula: string): Token[] {
  if (formula.length > MAX_FORMULA_LENGTH) throw new CalculationError(`The formula is too long (at most ${MAX_FORMULA_LENGTH} characters). Split it into several calculations.`);
  const tokens: Token[] = [];
  let at = 0;
  const match = (pattern: RegExp) => {
    pattern.lastIndex = at;
    return pattern.exec(formula);
  };
  while (at < formula.length) {
    if (/\s/.test(formula[at])) {
      at += 1;
      continue;
    }
    const number = match(NUMBER);
    if (number) {
      const end = at + number[0].length;
      if (/^,\p{Nd}{3}(?!\p{Nd})/u.test(formula.slice(end))) {
        throw new CalculationError(`Write “${number[0]}${formula.slice(end, end + 4)}” without the comma, or put a space after the comma if these are two numbers.`);
      }
      const value = toPlainCharacters(number[0]);
      if (value.length > 31) throw new CalculationError(`“${number[0].slice(0, 12)}…” has too many digits.`);
      tokens.push({ type: 'number', value, at, end });
      at = end;
    } else {
      const reference = match(REFERENCE);
      const name = reference ?? match(NAME);
      const symbol = name ? null : match(SYMBOL);
      if (name) {
        const text = reference ? reference[1] : name[0];
        tokens.push({ type: 'name', path: text.split('.').map((part) => part.trim()), text, at, end: at + name[0].length });
      } else if (symbol) {
        tokens.push({ type: 'symbol', value: SAME[symbol[0]] ?? symbol[0], at, end: at + symbol[0].length });
      } else {
        const sign = String.fromCodePoint(formula.codePointAt(at)!);
        if (/["'“”‘’]/.test(sign)) throw new CalculationError('Text in quotes can’t be used in a calculation. Compare texts in a Condition step.');
        throw new CalculationError(`“${sign}” can’t be used in a formula.`);
      }
      at += (name ?? symbol)![0].length;
    }
    if (tokens.length > MAX_TOKENS) throw new CalculationError('The formula has too many parts. Split it into several calculations.');
  }
  return tokens;
}

type Node =
  | { type: 'number'; value: Num }
  | { type: 'boolean'; value: boolean }
  | { type: 'name'; path: string[]; text: string }
  | { type: 'negate' | 'percent' | 'not' | 'plus'; of: Node }
  | { type: 'binary'; operator: string; left: Node; right: Node }
  | { type: 'call'; name: FunctionName; args: Node[] };

// Number of values each function takes. Lists count as one.
const FUNCTIONS = {
  sum: [1, 50], count: [1, 50], average: [1, 50], min: [1, 50], max: [1, 50],
  round: [1, 2], abs: [1, 1], if: [3, 3], positives: [1, 50], negatives: [1, 50], ifempty: [2, 2],
} as const;
type FunctionName = keyof typeof FUNCTIONS;
export const FUNCTION_NAMES = Object.keys(FUNCTIONS) as FunctionName[];
const OTHER_NAMES = new Map<string, FunctionName>([['avg', 'average'], ['mean', 'average'], ['positive', 'positives'], ['negative', 'negatives']]);

function functionNamed(name: string): FunctionName | undefined {
  const lower = name.toLowerCase();
  return FUNCTION_NAMES.find((item) => item === lower) ?? OTHER_NAMES.get(lower);
}

export type Formula = { root: Node; names: { path: string[]; text: string }[] };

const KEYWORDS = new Set(['and', 'or', 'not', 'true', 'false']);

/** Checks and takes apart a formula. Throws a CalculationError people can act on. */
export function parseFormula(formula: string): Formula {
  const tokens = tokenize(formula);
  if (tokens.length === 0) throw new CalculationError('The formula is empty.');
  const names: Formula['names'] = [];
  let index = 0;
  let depth = 0;

  const symbol = (value: string, offset = 0) => {
    const token = tokens[index + offset];
    return token?.type === 'symbol' && token.value === value;
  };
  const word = (value: string) => {
    const token = tokens[index];
    return token?.type === 'name' && token.text.toLowerCase() === value;
  };
  const show = (token: Token | undefined) => (token ? `“${formula.slice(token.at, token.end)}”` : 'the end of the formula');
  const deeper = <T,>(parse: () => T): T => {
    depth += 1;
    if (depth > MAX_DEPTH) throw new CalculationError('The formula has too many brackets inside each other. Split it into several calculations.');
    const result = parse();
    depth -= 1;
    return result;
  };
  const leftToRight = (next: () => Node, operators: string[]) => {
    let left = next();
    for (;;) {
      const operator = operators.find((item) => symbol(item) || (/^[a-z]/.test(item) && word(item)));
      if (!operator) return left;
      index += 1;
      left = { type: 'binary', operator, left, right: next() };
    }
  };

  const either = (): Node => leftToRight(both, ['or']);
  const both = (): Node => leftToRight(opposite, ['and']);
  const opposite = (): Node => {
    if (!word('not')) return comparison();
    index += 1;
    return { type: 'not', of: deeper(opposite) };
  };
  const comparison = (): Node => {
    const left = sum();
    const operator = ['<=', '>=', '!=', '=', '<', '>'].find((item) => symbol(item));
    if (!operator) return left;
    index += 1;
    return { type: 'binary', operator, left, right: sum() };
  };
  const sum = (): Node => leftToRight(product, ['+', '-']);
  const product = (): Node => leftToRight(signed, ['*', '/', '%']);
  const signed = (): Node => {
    if (!symbol('-') && !symbol('+')) return percent();
    const type = symbol('-') ? 'negate' : 'plus';
    index += 1;
    return { type, of: deeper(signed) };
  };
  // "18%" is a percentage; with a value right behind it, % is the remainder (10 % 3).
  const percent = (): Node => {
    const value = primary();
    const after = tokens[index + 1];
    const operandFollows = after && (after.type === 'number' || (after.type === 'name' && !KEYWORDS.has(after.text.toLowerCase())) || (after.type === 'symbol' && after.value === '('));
    if (!symbol('%') || operandFollows) return value;
    index += 1;
    return { type: 'percent', of: value };
  };
  const primary = (): Node => {
    const token = tokens[index];
    index += 1;
    if (token?.type === 'number') return { type: 'number', value: fromDigits(token.value) };
    if (token?.type === 'symbol' && token.value === '(') {
      const inner = deeper(either);
      close();
      return inner;
    }
    if (token?.type === 'name') {
      const lower = token.text.toLowerCase();
      if (lower === 'true' || lower === 'false') return { type: 'boolean', value: lower === 'true' };
      if (symbol('(') && !KEYWORDS.has(lower)) return call(token.text);
      if (!KEYWORDS.has(lower)) {
        names.push({ path: token.path, text: token.text });
        return { type: 'name', path: token.path, text: token.text };
      }
    }
    throw new CalculationError(`A number or a name is missing before ${show(token)}.`);
  };
  const close = () => {
    if (!symbol(')')) throw new CalculationError(tokens[index] ? `${show(tokens[index])} is not expected here.` : 'A closing bracket “)” is missing.');
    index += 1;
  };
  const call = (text: string): Node => {
    const name = functionNamed(text);
    if (!name) throw new CalculationError(`There is no function “${text}”. These can be used: ${FUNCTION_NAMES.join(', ')}.`);
    index += 1;
    const args: Node[] = [];
    if (!symbol(')')) {
      do args.push(deeper(either));
      while (symbol(',') && ++index);
    }
    close();
    const [least, most] = FUNCTIONS[name];
    if (args.length < least || args.length > most) {
      throw new CalculationError(`${name}() needs ${least === most ? least : `${least} to ${most}`} value${most === 1 ? '' : 's'}, separated by commas.`);
    }
    return { type: 'call', name, args };
  };

  const root = either();
  if (index < tokens.length) throw new CalculationError(`${show(tokens[index])} is not expected here.`);
  return { root, names };
}

/** The formula with names replaced; anything it can't read stays as it is. */
export function renameInFormula(formula: string, names: Map<string, string>) {
  let tokens: Token[];
  try {
    tokens = tokenize(formula);
  } catch {
    return formula;
  }
  let result = '';
  let last = 0;
  tokens.forEach((token, index) => {
    const next = tokens[index + 1];
    const called = next?.type === 'symbol' && next.value === '(';
    const name = token.type === 'name' && !called ? names.get(token.text) : undefined;
    if (!name) return;
    result += formula.slice(last, token.at) + name;
    last = token.end;
  });
  return result + formula.slice(last);
}

// ── Working it out ─────────────────────────────────────────────────────────

/** `given` is something read from a form or a step: only checked when it is used. */
export type Value =
  | { kind: 'number'; value: Num }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'list'; items: Num[] }
  | { kind: 'given'; value: unknown; name: string };

/** Finds what a name stands for, or throws. */
export type Lookup = (path: string[], text: string) => Value;

function toNumber(value: Value): Num {
  switch (value.kind) {
    case 'number':
      return value.value;
    case 'given':
      return readNumber(value.value, value.name);
    case 'boolean':
      throw new CalculationError('A comparison is yes or no, not a number. Use if(…) to turn it into one.');
    case 'list':
      throw new CalculationError('This is a list of numbers. Say what to do with it, for example sum(…).');
  }
}

function toCondition(value: Value): boolean {
  if (value.kind === 'boolean') return value.value;
  if (value.kind === 'given' && typeof value.value === 'boolean') return value.value;
  throw new CalculationError(`${value.kind === 'given' ? `“${value.name}”` : 'A number'} is not a yes/no value. Compare it with something, for example total > 100.`);
}

/** How many numbers all lists of one Calculate step may hold together, each use counted. About a second of work. */
export const MAX_WORK = 100_000;

/**
 * What one Calculate step has used so far. A formula of 500 characters can name
 * a list 200 times, and each calculation can use the list made by the one
 * before it, so a limit per list or per formula is not enough: 100 numbers
 * would become 625 million in four lines.
 */
export class Work {
  private left = MAX_WORK;
  // Every given list is taken apart and read once, however often it is used.
  private readonly items = new Map<unknown, unknown[]>();
  private readonly numbers = new Map<unknown, Num[]>();

  private spend(count: number) {
    this.left -= count;
    if (this.left < 0) throw new CalculationError(`This step works with too many numbers (at most ${MAX_WORK} in all its lists together). Use long lists fewer times.`);
  }

  private given(value: unknown, name: string) {
    let items = this.items.get(value);
    if (!items) this.items.set(value, (items = readItems(value, name)));
    return items;
  }

  numbersOf(value: Value): Num[] {
    if (value.kind === 'list') {
      this.spend(value.items.length);
      return value.items;
    }
    if (value.kind !== 'given') return [toNumber(value)];
    const items = this.given(value.value, value.name);
    this.spend(items.length);
    let numbers = this.numbers.get(value.value);
    if (!numbers) this.numbers.set(value.value, (numbers = items.map((item) => readNumber(item, value.name))));
    return numbers;
  }

  countOf(value: Value): number {
    if (value.kind === 'list') return value.items.length;
    if (value.kind !== 'given') return 1;
    const items = this.given(value.value, value.name);
    this.spend(items.length);
    return items.filter((item) => !isEmpty({ kind: 'given', value: item, name: value.name })).length;
  }
}

const isEmpty = (value: Value) =>
  value.kind === 'list' ? value.items.length === 0
    : value.kind === 'given' && (value.value === null || value.value === undefined || (typeof value.value === 'string' && value.value.trim() === '') || (Array.isArray(value.value) && value.value.length === 0));

const number = (value: Num): Value => ({ kind: 'number', value });
const ZERO = fromDigits('0');

function callFunction(name: FunctionName, args: Node[], lookup: Lookup, work: Work): Value {
  const value = (index: number) => evaluate(args[index], lookup, work);
  const numbers = () => args.flatMap((arg) => work.numbersOf(evaluate(arg, lookup, work)));
  const list = (items: Num[]): Value => {
    if (items.length > MAX_ITEMS) throw new CalculationError(`${name}() gives more than ${MAX_ITEMS} numbers.`);
    return { kind: 'list', items };
  };
  const some = () => {
    const list = numbers();
    if (list.length === 0) throw new CalculationError(`There are no numbers for ${name}().`);
    return list;
  };
  switch (name) {
    case 'sum':
      return number(numbers().reduce(add, ZERO));
    case 'count':
      return number(fromDigits(String(args.reduce((total, arg) => total + work.countOf(evaluate(arg, lookup, work)), 0))));
    case 'average': {
      const list = some();
      return number(divide(list.reduce(add, ZERO), fromDigits(String(list.length))));
    }
    case 'min':
      return number(some().reduce((least, item) => (compare(item, least) < 0 ? item : least)));
    case 'max':
      return number(some().reduce((most, item) => (compare(item, most) > 0 ? item : most)));
    case 'abs':
      return number(absolute(toNumber(value(0))));
    case 'round': {
      const decimals = args[1] ? toNumber(value(1)) : ZERO;
      if (!isWhole(decimals) || compare(absolute(decimals), fromDigits('15')) > 0) throw new CalculationError('round() needs a whole number of decimals, at most 15.');
      return number(round(toNumber(value(0)), Number(decimals.n)));
    }
    case 'positives':
      return list(numbers().filter((item) => compare(item, ZERO) > 0));
    case 'negatives':
      return list(numbers().filter((item) => compare(item, ZERO) < 0));
    case 'if':
      return toCondition(value(0)) ? value(1) : value(2);
    case 'ifempty': {
      const first = value(0);
      return isEmpty(first) ? value(1) : first;
    }
  }
}

const COMPARISONS = new Map<string, (order: number) => boolean>([
  ['=', (order) => order === 0], ['!=', (order) => order !== 0], ['<', (order) => order < 0],
  ['>', (order) => order > 0], ['<=', (order) => order <= 0], ['>=', (order) => order >= 0],
]);
const ARITHMETIC = new Map([['+', add], ['-', subtract], ['*', multiply], ['/', divide], ['%', remainder]]);

export function evaluate(node: Node, lookup: Lookup, work: Work): Value {
  switch (node.type) {
    case 'number':
      return number(node.value);
    case 'boolean':
      return { kind: 'boolean', value: node.value };
    case 'name':
      return lookup(node.path, node.text);
    case 'plus':
      return number(toNumber(evaluate(node.of, lookup, work)));
    case 'negate':
      return number(negate(toNumber(evaluate(node.of, lookup, work))));
    case 'percent':
      return number(percentOf(toNumber(evaluate(node.of, lookup, work))));
    case 'not':
      return { kind: 'boolean', value: !toCondition(evaluate(node.of, lookup, work)) };
    case 'call':
      return callFunction(node.name, node.args, lookup, work);
    case 'binary': {
      const left = evaluate(node.left, lookup, work);
      if (node.operator === 'and') return { kind: 'boolean', value: toCondition(left) && toCondition(evaluate(node.right, lookup, work)) };
      if (node.operator === 'or') return { kind: 'boolean', value: toCondition(left) || toCondition(evaluate(node.right, lookup, work)) };
      const a = toNumber(left);
      const b = toNumber(evaluate(node.right, lookup, work));
      const test = COMPARISONS.get(node.operator);
      if (test) return { kind: 'boolean', value: test(compare(a, b)) };
      return number(ARITHMETIC.get(node.operator)!(a, b));
    }
  }
}

/** A finished value for the result: a number (or text when a number would lose digits), yes/no, or a list. */
export function plainValue(value: Value, work: Work): number | string | boolean | (number | string)[] {
  if (value.kind === 'given') {
    if (typeof value.value === 'boolean') return value.value;
    if (Array.isArray(value.value)) return work.numbersOf(value).map(toPlain);
    return toPlain(toNumber(value));
  }
  if (value.kind === 'boolean') return value.value;
  return value.kind === 'list' ? work.numbersOf(value).map(toPlain) : toPlain(value.value);
}

