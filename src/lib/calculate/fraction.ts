// Exact numbers for the Calculate step: whole-number fractions, so adding,
// multiplying, dividing and comparing never round. Only toPlain() rounds, and
// only a result with no exact decimal form (100 / 3).

/** `unit` is the currency it was written with, so $5 is never added to ₹10. */
export type Num = { n: bigint; d: bigint; unit?: string };

export class CalculationError extends Error {}

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const TEN = BigInt(10);
/** Keeps repeated multiplication from using up memory. */
const LIMIT = TEN ** BigInt(400);

const abs = (value: bigint) => (value < ZERO ? -value : value);

function gcd(a: bigint, b: bigint) {
  let [x, y] = [abs(a), abs(b)];
  while (y !== ZERO) [x, y] = [y, x % y];
  return x;
}

function make(n: bigint, d: bigint, unit?: string): Num {
  const common = gcd(n, d) || ONE;
  const num: Num = { n: n / common, d: d / common, ...(unit ? { unit } : {}) };
  if (abs(num.n) > LIMIT || num.d > LIMIT) throw new CalculationError('The numbers get too large.');
  return num;
}

/** From plain digits: "12", "-0.50". The caller has checked the text. */
export function fromDigits(text: string, unit?: string): Num {
  const negative = text.startsWith('-');
  const [whole, decimals = ''] = text.replace('-', '').split('.');
  const n = BigInt(`${whole}${decimals}` || '0');
  return make(negative ? -n : n, TEN ** BigInt(decimals.length), unit);
}

/** From a JSON number, as it is written (0.1 is one tenth). */
export function fromNumber(value: number): Num {
  const [digits, exponent = '0'] = String(value).split('e');
  const base = fromDigits(digits);
  const shift = TEN ** BigInt(Math.abs(Number(exponent)));
  return Number(exponent) < 0 ? make(base.n, base.d * shift) : make(base.n * shift, base.d);
}

function sharedUnit(a: Num, b: Num) {
  if (a.unit && b.unit && a.unit !== b.unit) throw new CalculationError(`${a.unit} and ${b.unit} can't be added or compared: they are different currencies.`);
  return a.unit ?? b.unit;
}

export const add = (a: Num, b: Num) => make(a.n * b.d + b.n * a.d, a.d * b.d, sharedUnit(a, b));
export const negate = (a: Num): Num => ({ ...a, n: -a.n });
export const subtract = (a: Num, b: Num) => add(a, negate(b));
export const multiply = (a: Num, b: Num) => make(a.n * b.n, a.d * b.d, a.unit && b.unit ? undefined : (a.unit ?? b.unit));
export const isZero = (a: Num) => a.n === ZERO;
export const absolute = (a: Num) => (a.n < ZERO ? negate(a) : a);

export function divide(a: Num, b: Num) {
  if (isZero(b)) throw new CalculationError('Division by zero.');
  const sign = b.n < ZERO ? -ONE : ONE;
  return make(a.n * b.d * sign, a.d * abs(b.n), b.unit ? undefined : a.unit);
}

/** What is left after dividing; it has the sign of the first number. */
export function remainder(a: Num, b: Num) {
  if (isZero(b)) throw new CalculationError('Division by zero.');
  return make((a.n * b.d) % (b.n * a.d), a.d * b.d, a.unit);
}

/** Below, at or above zero, like a - b. */
export function compare(a: Num, b: Num) {
  sharedUnit(a, b);
  const difference = a.n * b.d - b.n * a.d;
  return difference === ZERO ? 0 : difference < ZERO ? -1 : 1;
}

export const isWhole = (a: Num) => a.d === ONE;

/** To so many decimals; halves go away from zero (2.5 → 3, -2.5 → -3). */
export function round(a: Num, decimals: number): Num {
  const scale = TEN ** BigInt(Math.abs(decimals));
  const [n, d] = decimals < 0 ? [abs(a.n), a.d * scale] : [abs(a.n) * scale, a.d];
  const nearest = (n * TWO + d) / (d * TWO);
  const signed = a.n < ZERO ? -nearest : nearest;
  return decimals < 0 ? make(signed * scale, ONE, a.unit) : make(signed, scale, a.unit);
}

function digitsOf(a: Num, decimals: number) {
  const { n, d } = round(a, decimals);
  const text = String((abs(n) * TEN ** BigInt(decimals)) / d).padStart(decimals + 1, '0');
  const cut = text.length - decimals;
  const fraction = text.slice(cut).replace(/0+$/, '');
  return `${n < ZERO ? '-' : ''}${text.slice(0, cut)}${fraction ? `.${fraction}` : ''}`;
}

const SIGNIFICANT = 15;

/**
 * As a JSON number when that is exact, otherwise as text with every digit. A
 * result with no exact decimal form gets 15 significant digits.
 */
export function toPlain(a: Num): number | string {
  let rest = a.d;
  let twos = 0;
  let fives = 0;
  for (; rest % TWO === ZERO; rest /= TWO) twos += 1;
  for (const five = BigInt(5); rest % five === ZERO; rest /= five) fives += 1;

  let text: string;
  if (rest === ONE) {
    text = digitsOf(a, Math.max(twos, fives));
  } else {
    // How far the first digit is from the decimal point: 1234.5 → 4, 0.0012 → -2.
    let size = String(abs(a.n)).length - String(a.d).length + 1;
    if (compare(absolute(a), size > 0 ? { n: TEN ** BigInt(size - 1), d: ONE, unit: a.unit } : { n: ONE, d: TEN ** BigInt(1 - size), unit: a.unit }) < 0) size -= 1;
    text = digitsOf(a, Math.max(0, SIGNIFICANT - size));
  }
  const number = Number(text);
  return String(number) === text ? number : text;
}
