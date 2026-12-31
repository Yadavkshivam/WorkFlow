import type { Prisma } from '@prisma/client';

// Postgres can't store the NUL character, and refuses half of a surrogate pair
// in JSON (what is left when a text is cut in the middle of an emoji).
const UNSTORABLE = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const everyUnstorable = new RegExp(UNSTORABLE, 'g');
const clean = (text: string) => (UNSTORABLE.test(text) ? text.replace(everyUnstorable, (char) => (char === '\u0000' ? '' : '\ufffd')) : text);

/** The same value with every text in it fit for the database. Returns what it was given when nothing had to change. */
export function storable<T>(value: T): T {
  if (typeof value === 'string') return clean(value) as T;
  if (Array.isArray(value)) {
    const items = value.map(storable);
    return items.some((item, index) => item !== value[index]) ? (items as T) : value;
  }
  // Plain objects only: a Date or a class keeps its own way into JSON.
  if (value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    let changed = false;
    const entries = Object.entries(value).map(([key, item]) => {
      const next = [clean(key), storable(item)] as const;
      changed ||= next[0] !== key || next[1] !== item;
      return next;
    });
    return changed ? (Object.fromEntries(entries) as T) : value;
  }
  return value;
}

/** JSON.parse for what comes from outside: throws on invalid JSON, and leaves out what can't be stored. */
export const parseJson = (text: string): unknown => storable(JSON.parse(text));

/**
 * For storing graph data (React Flow nodes/edges, run details) in Json columns.
 * These values come from JSON (the browser or a stored run), so they are
 * JSON-serialisable; Prisma's input type just can't see that through their
 * TypeScript types. One documented cast instead of `as any` at every call.
 */
export function asJson(value: unknown): Prisma.InputJsonValue {
  return storable(value) as Prisma.InputJsonValue;
}
