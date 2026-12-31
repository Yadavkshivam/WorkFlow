import { storable } from './json';

/**
 * One filter from an address. People edit addresses and bots try everything:
 * a value given twice counts once, and what Postgres can't hold is left out.
 */
export function oneParam(value: string | string[] | undefined): string | undefined {
  const text = Array.isArray(value) ? value[0] : value;
  return text ? storable(text) || undefined : undefined;
}
