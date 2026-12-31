/**
 * @jest-environment node
 */
import { Prisma } from '@prisma/client';
import { calculate, calculationProblems, renameInFormula, tidyCalculations, type Sources } from '..';
import { readNumber } from '../read-number';
import { toPlain } from '../fraction';

// Prisma's Decimal (decimal.js) is the independent reference.
const { Decimal } = Prisma;
const Exact = Decimal.clone({ precision: 200 });

const work = (formula: string, values: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  calculate([{ name: 'x', formula }], { connected: [{ name: 'Result', value: values }], inputs }).results.x;
const fails = (formula: string, values?: Record<string, unknown>, inputs?: Record<string, unknown>) => {
  try {
    work(formula, values, inputs);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error(`"${formula}" did not fail`);
};

describe('reading numbers', () => {
  it.each<[unknown, number | string]>([
    ['+40', 40], ['-60', -60], ['−60', -60], ['– 60', -60], ['+ 40', 40], ['＋４０', 40], ['0', 0], ['-0', 0], ['007', 7], ['.5', 0.5],
    ['₹1,200.50', 1200.5], ['Rs. 1,20,000', 120000], ['Rs.50', 50], ['rs 1,20,00,000', 12000000], ['₹ 500/-', 500], ['-₹500', -500], ['₹-500', -500], ['₹ - 500', -500],
    ['1200 INR', 1200], ['12.50 €', 12.5], ['$1,234,567.89', 1234567.89], ['US$ 5', 5], ['$5 USD', 5], ['500 rupees', 500], ['रु. 500', 500], ['500 रुपये', 500],
    ['(500)', -500], ['(₹1,200.50)', -1200.5], ['₹(500)', -500], ['( 500 )', -500], ['(12%)', -0.12],
    ['12%', 0.12], ['12.5 %', 0.125], ['-12%', -0.12], ['१,२००', 1200], ['₹५०.२५', 50.25], ['٤٠', 40], ['१८%', 0.18],
    ['\u00a01,200\u00a0', 1200], [40, 40], [-0.1, -0.1], [1e-7, '0.0000001'], [1e21, '1000000000000000000000'], ['12345678901234567.89', '12345678901234567.89'], ['9007199254740993', '9007199254740993'],
  ])('reads %p as %p', (written, expected) => {
    expect(toPlain(readNumber(written, 'amount'))).toBe(expected);
  });

  it.each([
    'abc', '40 profit', 'profit 40', '1.200,50', '1200,50', '12,34', '1,234,56', '0,500', '1,2000', '1 200', '40 60', '40-60', '40-', '-', '+', '--5', '+-5', '-(500)', '(-500)', '(500',
    '10 kg', '2k', '5 lakh', '1.5 crore', '1e5', '0x10', '1.2.3', '5.', '10/2', '½', '10²', '½5', 'NaN', 'Infinity', '12%%', '₹12%', '$5 INR', '€5 $', '12/12/2026', '2026-12-31', '५०abc', '~40', '40?', '4O', '1'.repeat(31), '40\n60',
  ])('refuses %p and names it', (written) => {
    expect(() => readNumber(written, 'amount')).toThrow(/“.+” in “amount” is not clearly one number/);
  });

  it('explains empty, yes/no, files, lists and objects', () => {
    for (const empty of ['', '  ', null, undefined]) expect(() => readNumber(empty, 'amount')).toThrow('“amount” is empty');
    expect(() => readNumber(true, 'paid')).toThrow('“paid” is yes, not a number');
    expect(() => readNumber('data:image/png;base64,AAAA', 'photo')).toThrow('“photo” is a file');
    expect(() => readNumber([1], 'list')).toThrow('for example sum(list)');
    expect(() => readNumber({ a: 1 }, 'thing')).toThrow('holds several fields');
    expect(() => readNumber(NaN, 'n')).toThrow();
    expect(() => readNumber('1.200,50', 'amount')).toThrow('Write decimals with a dot');
  });
});

describe('formulas', () => {
  it.each<[string, unknown]>([
    ['0.1 + 0.2', 0.3], ['1 + 2 * 3', 7], ['(1 + 2) * 3', 9], ['10 - 3 - 2', 5], ['100 / 10 / 2', 5], ['-2 * -3', 6], ['- (2 + 3)', -5], ['2 - -3', 5], ['+5', 5],
    ['10 % 3', 1], ['-10 % 3', -1], ['10 % (3)', 1], ['5.5 % 2', 1.5], ['18%', 0.18], ['200 * 18%', 36], ['18% * 200', 36], ['200 + 10% - 1', 199.1], ['round(10 % 3)', 1],
    ['100 / 3', 33.3333333333333], ['100 / 3 * 3', 100], ['1 / 3 + 1 / 3 + 1 / 3 = 1', true], ['2 / 3', 0.666666666666667], ['1 / 3000', 0.000333333333333333], ['1 / 3000000000', '0.000000000333333333333333'], ['0.1 * 3', 0.3], ['1.1 * 1.1', 1.21],
    ['3 × 4 ÷ 2 − 1', 5], ['1 < 2', true], ['2 <= 2', true], ['2 ≥ 3', false], ['0.1 + 0.2 = 0.3', true], ['1 == 1', true], ['1 != 1', false], ['1 <> 2', true],
    ['1 < 2 and 2 < 1', false], ['1 < 2 or 1 / 0 > 1', true], ['not 1 > 2', true], ['NOT (1 > 2) AND true', true], ['1 > 2 or not false', true],
    ['round(2.5)', 3], ['round(-2.5)', -3], ['round(1.005, 2)', 1.01], ['round(1234, -2)', 1200], ['round(-1250, -2)', -1300], ['round(33.33333, 2)', 33.33], ['abs(-5)', 5], ['abs(5)', 5],
    ['if(1 > 2, 1 / 0, 7)', 7], ['if(2 > 1, 5, 6)', 5], ['IF(true, 1, 2)', 1], ['Sum(1, 2, 3)', 6], ['min(3, 1, 2)', 1], ['max(3, 1, 2)', 3], ['avg(1, 2)', 1.5], ['१० + ५', 15],
  ])('%s = %p', (formula, expected) => {
    expect(work(formula)).toBe(expected);
  });

  it('works with lists', () => {
    const values = { numbers: ['+40', '-60', '₹1,000'], none: [], mixed: [1, '2'] };
    expect(work('sum(numbers)', values)).toBe(980);
    expect(work('count(numbers)', values)).toBe(3);
    expect(work('average(numbers)', { numbers: ['+40', '-60'] })).toBe(-10);
    expect(work('min(numbers)', values)).toBe(-60);
    expect(work('max(numbers)', values)).toBe(1000);
    expect(work('positives(numbers)', values)).toEqual([40, 1000]);
    expect(work('sum(positives(numbers)) - 1', values)).toBe(1039);
    expect(work('sum(negatives(numbers))', values)).toBe(-60);
    expect(work('count(negatives(numbers))', values)).toBe(1);
    expect(work('numbers', values)).toEqual([40, -60, 1000]);
    expect(work('sum(mixed, 3, numbers)', values)).toBe(986);
    expect(work('sum(none)', values)).toBe(0);
    expect(work('count(none)', values)).toBe(0);
    expect(fails('average(none)', values)).toContain('no numbers for average()');
    expect(fails('max(none)', values)).toContain('no numbers for max()');
    expect(fails('numbers * 2', values)).toContain('“numbers” is a list');
    expect(fails('positives(numbers) + 1', values)).toContain('list of numbers');
    expect(fails('sum(numbers)', { numbers: ['+40', 'six'] })).toBe('“x”: “six” in “numbers” is not clearly one number.');
    expect(fails('sum(numbers)', { numbers: ['+40', ''] })).toContain('“numbers” is empty');
    expect(fails('sum(numbers)', { numbers: Array(5_001).fill('1') })).toContain('more than 5000 items');
    expect(work('sum(numbers)', { numbers: Array(5_000).fill('0.1') })).toBe(500);
  });

  it('takes a text as a list only when that is clear', () => {
    expect(work('sum(note)', { note: '+40 -60' })).toBe(-20);
    expect(work('sum(note)', { note: '+40, -60; +5' })).toBe(-15);
    expect(work('sum(note)', { note: ' + 40 - 60\n\n₹1,200\n(200)' })).toBe(980);
    expect(work('count(note)', { note: '+1,200' })).toBe(1);
    for (const note of ['40 60', '40 -60', '1, 200', '+1 200']) expect(fails('sum(note)', { note })).toContain('not clearly one number');
  });

  it('never adds different currencies', () => {
    expect(fails('sum(prices)', { prices: ['$5', '₹10'] })).toContain('USD and INR');
    expect(fails('a - b', { a: '€5', b: '£5' })).toContain('different currencies');
    expect(fails('a > b', { a: '€5', b: '£5' })).toContain('different currencies');
    expect(work('a * b', { a: '$5', b: '₹83' })).toBe(415); // a rate
    expect(work('sum(prices) * 2', { prices: ['Rs 5', '₹10', '1 INR', '4'] })).toBe(40);
  });

  it('finds values by name, and tells functions and values apart', () => {
    const values = { total: '10', count: '2', sum: 5, Input: 1, nested: { price: '3', deep: { er: 4 } } };
    expect(work('total / count', values)).toBe(5);
    expect(work('sum(sum, count)', values)).toBe(7);
    expect(work('Input.total + Result.total', { total: 1 })).toBe(2);
    expect(work('nested.price * nested.deep.er', values)).toBe(12);
    expect(work('{{Input.total}} * {{inputs.opening balance}}', { total: 3 }, { 'opening balance': '₹4' })).toBe(12);
    expect(work('inputs.amount * 2', {}, { amount: 4 })).toBe(8);
    expect(work('amount * 2', {}, { amount: 4 })).toBe(8);
    expect(work('amount', { amount: 1 }, { amount: 4 })).toBe(1);
    expect(work('ifempty(discount, 0) + 1', { discount: null })).toBe(1);
    expect(work('ifempty(discount, 0) + 1', { discount: '5' })).toBe(6);
    expect(work('if(paid, 1, 2)', { paid: false })).toBe(2);
    expect(fails('totl + 1', values)).toContain('nothing called “totl”');
    expect(fails('totl + 1', { total: 1 }, { rent: 2 })).toContain('You can use: total, inputs.rent.');
    expect(fails('discount + 1', { discount: '' })).toContain('“discount” is empty');
  });

  it('works out several calculations in order', () => {
    const sources: Sources = { connected: [{ name: 'Result', value: { numbers: ['+40', '-60'], note: 'today', photo: 'data:image/png;base64,AA' } }], inputs: { rent: 10 } };
    expect(calculate([
      { name: 'income', formula: 'sum(positives(numbers))' },
      { name: 'spent', formula: 'abs(sum(negatives(numbers)))' },
      { name: 'total', formula: 'income - spent - inputs.rent' },
      { name: 'loss', formula: 'total < 0' },
    ], sources)).toEqual({
      results: { income: 40, spent: 60, total: -30, loss: true },
      all: { numbers: ['+40', '-60'], note: 'today', income: 40, spent: 60, total: -30, loss: true },
    });
    // A third of a hundred stays exact on the way to the next formula.
    expect(calculate([{ name: 'each', formula: '100 / 3' }, { name: 'back', formula: 'each * 3' }], { connected: [], inputs: {} }).results).toEqual({ each: 33.3333333333333, back: 100 });
    // A result may have the name of a field it is worked out from.
    expect(calculate([{ name: 'total', formula: 'total * 2' }], { connected: [{ name: 'Result', value: { total: 4 } }], inputs: {} }).all).toEqual({ total: 8 });
  });

  it('refuses to choose between two connected values with one name', () => {
    const two = (a: unknown, b: unknown) => () => calculate([{ name: 'x', formula: 'price' }], { connected: [{ name: 'Result', value: { price: a } }, { name: 'price', value: b }], inputs: {} }).results.x;
    expect(two(1, 2)).toThrow('comes from two connected steps');
    expect(two(1, 1)()).toBe(1);
  });

  it.each([
    ['1 +', 'missing before the end'], ['* 2', 'missing before “*”'], ['(1 + 2', 'closing bracket'], ['1 + 2)', '“)” is not expected'], ['1 2', '“2” is not expected'], ['sum()', 'needs 1 to 50 values'], ['round(1,)', 'missing before “)”'],
    ['if(1 > 2, 3)', 'needs 3 values'], ['abs(1, 2)', 'needs 1 value,'], ['pow(2, 3)', 'no function “pow”'], ['2 ^ 3', '“^” can’t be used'], ['"a" = "b"', 'Text in quotes'], ['1 / 0', 'Division by zero'], ['1 % 0', 'Division by zero'], ['1 % (0)', 'Division by zero'], ['', 'empty'],
    ['1,000 + 1', '“1,000” without the comma'], ['max(1,20,000)', 'without the comma'], ['1 < 2 < 3', '“<” is not expected'], ['(1 < 2) + 1', 'yes or no, not a number'], ['if(5, 1, 2)', 'not a yes/no value'], ['not 5', 'not a yes/no value'], ['5 and 6', 'not a yes/no value'],
    ['round(1, 99)', 'whole number of decimals'], ['round(1, 0.5)', 'whole number of decimals'], ['and(1)', 'missing before “and”'], ['1 + inputs', 'which form field'],
  ])('explains what is wrong with %p', (formula, message) => {
    expect(fails(formula)).toContain(message);
  });
});

describe('attacks', () => {
  it('reaches nothing but the values it was given', () => {
    const values = { total: 1, nested: { a: 1 }, list: [1, 2] };
    for (const formula of [
      'constructor', 'Input.constructor', 'nested.constructor', 'nested.__proto__', '__proto__', 'toString', 'nested.hasOwnProperty', 'list.length', 'list.constructor.constructor', 'inputs.__proto__', 'inputs.constructor.constructor',
      'process', 'globalThis', 'this', 'require', 'window.alert', 'total.constructor', '{{constructor.constructor}}', '{{__proto__.polluted}}',
    ]) {
      expect(fails(formula, values, { a: 1 })).toMatch(/nothing called|not in the data/);
    }
    for (const formula of ['constructor("return 1")()', 'eval(1)', 'total.constructor(1)', 'process.exit(1)', '(() => 1)()', '`${1}`', 'total[0]', 'a = b; c', 'x => x', '1; 2', 'new Date()', '{}', '\\u0061']) {
      expect(() => work(formula, values)).toThrow();
    }
  });

  it('does not change prototypes, and shows such fields as plain data', () => {
    const value = JSON.parse('{"__proto__": {"polluted": 1}, "constructor": "5", "numbers": ["1"]}');
    const { all } = calculate([{ name: 'x', formula: 'sum(numbers) + constructor' }], { connected: [{ name: 'Result', value }], inputs: {} });
    expect(all.x).toBe(6);
    expect(Object.getPrototypeOf(all)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(calculationProblems([{ name: '__proto__', formula: '1' }])[0]).toContain('can\'t be the name');
    expect(calculationProblems([{ name: '__branch', formula: '1' }])).toHaveLength(1);
  });

  // R-1: each of these passed every check on its own, and took the server down.
  it('refuses lists that grow from line to line, and lists used too often, quickly', () => {
    const started = Date.now();
    const times = (what: string, count: number) => Array(count).fill(what).join(',');
    const run = (formulas: string[], a: unknown) => () => calculate(formulas.map((formula, i) => ({ name: `p${i}`, formula })), { connected: [{ name: 'a', value: a }], inputs: {} });
    const chain = (names: string[]) => names.map((name) => `positives(${times(name, 50)})`);
    expect(run(chain(['a', 'p0', 'p1', 'p2']), Array(100).fill('1'))).toThrow('“p1”: This step works with too many numbers');
    expect(run(chain(['a']).concat(`negatives(${times('p0', 50)})`), Array(100).fill('-1'))).not.toThrow(); // nothing in it
    expect(run([`negatives(${times('a', 50)})`], Array(101).fill('-1'))).toThrow('more than 5000');

    const long = Array(5_000).fill('123456789012345678901234567.891');
    for (const formula of [`sum(${times('a', 50)})`, `count(${times('a', 50)})`, times('a', 40).split(',').map((name) => `sum(${name})`).join('+'), `max(${times('a', 50)})`]) expect(run([formula], long)).toThrow('too many numbers');
    // Two hundred uses, spread over the calculations of one step.
    expect(run(Array(4).fill(`max(${times('a', 50)})`), long)).toThrow('too many numbers');
    expect(run(Array(20).fill(`sum(${times('a', 10)})`), long)).toThrow('“p2”: This step works with too many numbers');
    // Results that are lists count too.
    expect(run(Array(20).fill('positives(a)'), long)).toThrow('too many numbers');
    expect(run(['sum(a)', 'average(a)', 'count(a)', 'min(a)', 'max(a)', 'sum(positives(a)) - sum(negatives(a))'], long)()).toEqual(expect.objectContaining({ results: expect.objectContaining({ p2: 5_000 }) }));
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('reads a list once, however often it is used', () => {
    let reads = 0;
    const numbers = new Proxy(['1', '2'], { get: (target, key) => ((reads += key === '0' ? 1 : 0), Reflect.get(target, key)) });
    const { results } = calculate([{ name: 'x', formula: 'sum(a) + sum(a, a) + max(a)' }], { connected: [{ name: 'a', value: numbers }], inputs: {} });
    expect([results.x, reads]).toEqual([11, 1]);
  });

  it('refuses very long, deep and large formulas quickly', () => {
    const started = Date.now();
    expect(fails('1+'.repeat(300))).toContain('too long');
    expect(fails(`${'('.repeat(40)}1${')'.repeat(40)}`)).toContain('too many brackets');
    expect(fails(`${'-'.repeat(200)}1`)).toContain('too many brackets');
    expect(fails(`${'not '.repeat(100)}true`)).toContain('too many brackets');
    expect(fails(`${'abs('.repeat(60)}1${')'.repeat(60)}`)).toContain('too many brackets');
    expect(fails('9'.repeat(40))).toContain('too many digits');
    expect(work(`1${'+1'.repeat(149)}`)).toBe(150);
    expect(fails(`1${'+1'.repeat(150)}`)).toContain('too many parts');
    // Squaring again and again would need a number with millions of digits.
    const squares = Array.from({ length: 20 }, (_, i) => ({ name: `n${i + 1}`, formula: i ? `n${i} * n${i}` : '9999999999' }));
    expect(() => calculate(squares, { connected: [], inputs: {} })).toThrow('too large');
    expect(work('n + 1', { n: 1e308 })).toMatch(/^10{307}1$/);
    expect(fails(`${'9'.repeat(30)}*`.repeat(15) + '9'.repeat(30))).toContain('too large');
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('reads hostile texts in no time', () => {
    const started = Date.now();
    for (const text of [`${'1,'.repeat(50_000)}`, ' '.repeat(100_000), `${'+1 '.repeat(4_000)}x`, `1${','.repeat(100_000)}`, `(${' '.repeat(100_000)}`, `${'-'.repeat(100_000)}5`, `5${' '.repeat(50_000)}%x`, '+ '.repeat(50_000)]) {
      expect(() => work('sum(a)', { a: text })).toThrow();
    }
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe('against a reference', () => {
  // The same numbers every time, so a failure can be repeated.
  let seed = 20261231;
  const random = (below: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((seed / 2_147_483_648) * below);
  };
  const literal = () => `${random(3) ? random(1_000) : random(1_000_000_000)}${random(2) ? `.${String(random(10_000)).padStart(4, '0')}` : ''}`;
  type Built = { text: string; value: InstanceType<typeof Decimal> | null };
  const build = (depth: number): Built => {
    if (depth === 0 || random(4) === 0) {
      const text = literal();
      return { text, value: new Exact(text) };
    }
    const operator = '+-*/%'[random(5)];
    const left = build(depth - 1);
    const right = build(depth - 1);
    const text = `(${left.text}) ${operator} (${right.text})`;
    if (!left.value || !right.value || ('/%'.includes(operator) && right.value.isZero())) return { text, value: null };
    const value = operator === '+' ? left.value.plus(right.value) : operator === '-' ? left.value.minus(right.value) : operator === '*' ? left.value.times(right.value) : operator === '/' ? left.value.div(right.value) : left.value.mod(right.value);
    return { text, value };
  };

  it('works out 3,000 random formulas correctly', () => {
    let divided = 0;
    for (let i = 0; i < 3_000; i += 1) {
      const { text, value } = build(3);
      if (text.length > 500) continue;
      if (!value) {
        expect(fails(text)).toContain('Division by zero');
        divided += 1;
        continue;
      }
      const result = new Exact(String(work(text)));
      const difference = result.minus(value).abs();
      // Exact, or right in every one of 15 digits when there is no exact form.
      // (The remainder of an endless fraction is beyond the reference itself.)
      if (/%/.test(text) && /\//.test(text)) continue;
      const allowed = text.includes('/') ? value.abs().times('1e-14') : new Exact(0);
      if (difference.gt(allowed)) throw new Error(`${text} gave ${result}, expected ${value}`);
    }
    expect(divided).toBeLessThan(300);
  });

  it('adds 500 random lists written in many ways', () => {
    const group = (digits: string, indian: boolean) => digits.replace(indian ? /\B(?=(\d{2})*\d{3}$)/g : /\B(?=(\d{3})+$)/g, ',');
    for (let i = 0; i < 500; i += 1) {
      let expected = new Exact(0);
      const list = Array.from({ length: 1 + random(30) }, () => {
        const whole = String(random(100_000_000));
        const cents = random(2) ? `.${String(random(100)).padStart(2, '0')}` : '';
        const negative = random(2) === 1;
        expected = expected.plus(new Exact(`${negative ? '-' : ''}${whole}${cents}`));
        const body = `${random(2) ? '₹' : ''}${random(3) ? group(whole, random(2) === 1) : whole}${cents}`;
        return negative ? ['-', '−', '– '][random(3)] + body : random(4) === 0 ? `+${body}` : random(4) === 0 ? ` ${body} ` : body;
      }).map((text) => (text.startsWith('-') && random(3) === 0 ? `(${text.slice(1)})` : text));
      expect(String(work('sum(list)', { list }))).toBe(expected.toFixed());
    }
  });
});

describe('checks before running', () => {
  const known = { connected: new Set(['numbers', 'total']), inputs: new Set(['rent']) };
  const problems = (...list: [string, string][]) => calculationProblems(list.map(([name, formula]) => ({ name, formula })), known);

  it('accepts good calculations', () => {
    expect(problems(['a', 'sum(numbers) - inputs.rent'], ['b', 'a + Input.total + rent + Result.numbers'])).toEqual([]);
    expect(calculationProblems([{ name: 'a', formula: 'anything + inputs.else' }])).toEqual([]);
  });

  it.each<[[string, string][], string]>([
    [[], 'at least one'], [[['', '1']], 'a name'], [[['2x', '1']], "can't be a name"], [[['result', '1']], 'result_value'], [[['a', '1'], ['a', '2']], 'Two calculations'],
    [[['a', 'sum(nubers)']], 'nothing called “nubers” here. You can use: numbers, total, inputs.rent.'], [[['a', 'inputs.tax']], 'no field “tax”'], [[['a', 'b'], ['b', '1']], 'worked out later'],
    [[['a', '1'], ['b', 'a.x']], 'is a number'], [[['a', 'inputs']], 'which form field'], [[['a', '1 +']], 'missing before'],
    [Array.from({ length: 21 }, (_, i) => [`n${i}`, '1'] as [string, string]), 'at most 20'],
  ])('finds the problem in %j', (list, message) => {
    expect(problems(...list).join('\n')).toContain(message);
  });

  it('renames values in formulas without touching functions', () => {
    expect(renameInFormula('sum(sum) + my.sum + sum', new Map([['sum', 'all']]))).toBe('sum(all) + my.sum + all');
    expect(renameInFormula('not "readable"', new Map([['not', 'x']]))).toBe('not "readable"');
    expect(tidyCalculations([{ name: 'result', formula: '1' }, { name: 'after', formula: 'result * 2' }], (name) => name)).toEqual([
      expect.objectContaining({ name: 'result_value', formula: '1' }), expect.objectContaining({ name: 'after', formula: 'result_value * 2' }),
    ]);
  });
});
