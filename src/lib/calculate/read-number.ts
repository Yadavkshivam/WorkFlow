import { CalculationError, divide, fromDigits, fromNumber, type Num } from './fraction';

// Reads numbers the way people write them: +40, −60, ₹1,200.50, Rs. 1,20,000,
// (500), 12%, ५०. Anything that could mean two things is refused, never guessed.
// A dot is always the decimal point; commas are only accepted where they group
// thousands or lakhs.

const MAX_DIGITS = 30;
export const MAX_ITEMS = 5_000;

const ZERO_DIGITS = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0xff10];

/** Digits of other scripts, minus signs and special spaces as plain ones. */
export function toPlainCharacters(text: string) {
  return text
    .replace(/\p{Nd}/gu, (digit) => {
      const code = digit.codePointAt(0)!;
      const zero = ZERO_DIGITS.find((start) => code >= start && code < start + 10);
      return zero === undefined ? digit : String(code - zero);
    })
    .replace(/[\u2212\u2010-\u2014\ufe63\uff0d]/g, '-')
    .replace(/[\uff0b\ufe62]/g, '+')
    .replace(/\u066b/g, '.')
    .replace(/\u066c/g, ',')
    .replace(/[\u066a\uff05\ufe6a]/g, '%')
    .replace(/[\u200e\u200f\u2066-\u2069]/g, '')
    .replace(/[^\S\n]/g, ' ');
}

const CURRENCY: Record<string, string> = {
  '₹': 'INR', '₨': 'INR', rs: 'INR', 'rs.': 'INR', re: 'INR', 're.': 'INR', rupee: 'INR', rupees: 'INR', 'रु': 'INR', 'रु.': 'INR', 'रू': 'INR', 'रुपये': 'INR', 'रुपए': 'INR', 'रुपया': 'INR',
  $: 'USD', us$: 'USD', dollar: 'USD', dollars: 'USD', '€': 'EUR', euro: 'EUR', euros: 'EUR', '£': 'GBP', a$: 'AUD', c$: 'CAD', s$: 'SGD', hk$: 'HKD', r$: 'BRL',
  '¥': '¥', '₩': 'KRW', '₽': 'RUB', '₦': 'NGN', '₱': 'PHP', '₫': 'VND', '฿': 'THB', '₺': 'TRY', '₴': 'UAH', '₪': 'ILS', '৳': 'BDT',
};
const CODES = 'INR USD EUR GBP AED AUD BDT BRL CAD CHF CNY CZK DKK EGP HKD HUF IDR ILS JPY KES KRW KWD LKR MXN MYR NGN NOK NPR NZD OMR PHP PKR PLN QAR RON RUB SAR SEK SGD THB TRY TZS UAH UGX VND ZAR';
for (const code of CODES.split(' ')) CURRENCY[code.toLowerCase()] = code;

const escaped = Object.keys(CURRENCY).sort((a, b) => b.length - a.length).map((mark) => mark.replace(/[.$]/g, '\\$&')).join('|');
const MARK_BEFORE = new RegExp(`^(?:${escaped})\\s*`, 'iu');
const MARK_AFTER = new RegExp(`\\s*(?:${escaped})$`, 'iu');

const unitOf = (mark: string) => CURRENCY[mark.trim().toLowerCase()];

const PLAIN = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
const THOUSANDS = /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/;
const LAKHS = /^[1-9]\d?(?:,\d{2})*,\d{3}(?:\.\d+)?$/;

/** The number in a text, or null when it is not clearly one number. */
export function parseNumber(input: string): Num | null {
  let text = toPlainCharacters(input).trim();
  if (text.length > 80 || text.includes('\n')) return null;
  let negative = false;
  let signed = false;
  let unit: string | undefined;

  const takeSign = () => {
    const sign = text.match(/^([+-])\s*/);
    if (!sign) return true;
    if (signed) return false;
    signed = true;
    negative = sign[1] === '-';
    text = text.slice(sign[0].length);
    return true;
  };
  const takeMark = (pattern: RegExp) => {
    const mark = text.match(pattern);
    if (!mark) return true;
    const found = unitOf(mark[0]);
    if (unit && unit !== found) return false;
    unit = found;
    text = pattern === MARK_BEFORE ? text.slice(mark[0].length) : text.slice(0, -mark[0].length);
    return true;
  };

  if (!takeSign() || !takeMark(MARK_BEFORE) || !takeSign()) return null;
  const brackets = text.match(/^\(\s*(.*?)\s*\)$/);
  if (brackets) {
    // Bookkeeping: (500) is 500 less.
    if (signed) return null;
    signed = true;
    negative = true;
    text = brackets[1];
    if (!takeMark(MARK_BEFORE)) return null;
  }
  text = text.replace(/\s*\/[-=]$/, ''); // Rs 500/-
  if (!takeMark(MARK_AFTER)) return null;
  const percent = /\s*%$/.test(text);
  if (percent) {
    if (unit) return null;
    text = text.replace(/\s*%$/, '');
  }
  if (!PLAIN.test(text) && !THOUSANDS.test(text) && !LAKHS.test(text)) return null;
  const digits = text.replace(/,/g, '');
  if (digits.replace('.', '').length > MAX_DIGITS) return null;
  const value = fromDigits(`${negative ? '-' : ''}${digits}`, unit);
  return percent ? percentOf(value) : value;
}

const HUNDRED = fromDigits('100');
export const percentOf = (value: Num) => divide(value, HUNDRED);

const shorten = (text: string) => (text.length > 60 ? `${text.slice(0, 60)}…` : text).replace(/\s+/g, ' ');

function describe(value: unknown) {
  if (typeof value === 'string') return `“${shorten(value)}”`;
  return shorten(JSON.stringify(value) ?? String(value));
}

/** A value from a form or an earlier step as a number, or a clear refusal. */
export function readNumber(value: unknown, name: string): Num {
  if (typeof value === 'number' && Number.isFinite(value)) return fromNumber(value);
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) throw new CalculationError(`“${name}” is empty, so there is no number to use.`);
  if (typeof value === 'boolean') throw new CalculationError(`“${name}” is ${value ? 'yes' : 'no'}, not a number.`);
  if (typeof value === 'string') {
    if (value.startsWith('data:')) throw new CalculationError(`“${name}” is a file, not a number. Let an AI step read its numbers first.`);
    const number = parseNumber(value);
    if (number) return number;
    const european = value.length < 80 && /^\D*\d[\d.]*,\d{1,2}\D*$/.test(toPlainCharacters(value)) ? ' Write decimals with a dot, like 1200.50.' : '';
    throw new CalculationError(`${describe(value)} in “${name}” is not clearly one number.${european}`);
  }
  if (Array.isArray(value)) throw new CalculationError(`“${name}” is a list. Say what to do with it, for example sum(${name}).`);
  throw new CalculationError(`“${name}” holds several fields, not a number.`);
}

/**
 * The items of a list. A text counts as a list when every line is an item, or
 * when every number carries its own sign ("+40 -60"); otherwise it is one item.
 */
export function readItems(value: unknown, name: string): unknown[] {
  let items: unknown[];
  if (Array.isArray(value)) items = value;
  else if (typeof value === 'string' && value.trim() !== '' && !value.startsWith('data:')) {
    items = value.split('\n').filter((line) => line.trim() !== '').flatMap((line) => {
      const parts = toPlainCharacters(line).replace(/ +/g, ' ').trim().split(/(?: ?[,;] ?| )(?=[+-])/);
      return parts.length > 1 && parts.every((part) => /^[+-]/.test(part)) ? parts : [line];
    });
  } else items = [value];
  if (items.length > MAX_ITEMS) throw new CalculationError(`“${name}” has more than ${MAX_ITEMS} items.`);
  return items;
}
