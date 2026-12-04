import { Prisma } from '@prisma/client';

const VENDOR_SUFFIXES = new Set([
  'pvt', 'private', 'ltd', 'limited', 'llp', 'llc', 'inc', 'incorporated', 'co', 'corp',
  'corporation', 'company', 'gmbh', 'plc', 'sa', 'ag', 'bv', 'pte', 'pty', 'the',
]);

// "ACME Pvt. Ltd." and "Acme Pvt Ltd" both become "acme".
export function vendorKey(name: string | null | undefined) {
  if (!name) return null;
  const words = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const kept = words.filter((word) => !VENDOR_SUFFIXES.has(word));
  const key = (kept.length > 0 ? kept : words).join(' ');
  return key || null;
}

// "INV-0042", "inv 0042" and "INV/0042" all become "INV0042".
export function documentNumberKey(value: string | null | undefined) {
  if (!value) return null;
  const key = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return key || null;
}

export function descriptionKey(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Accepts "1,234.50", "$1234.5", " 12 " -> Decimal; anything else -> null.
export function parseDecimal(value: unknown): Prisma.Decimal | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Prisma.Decimal) return value;
  const text = String(value).replace(/[\s,]/g, '').replace(/^[^\d-]+/, '');
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  return new Prisma.Decimal(text);
}

// Accepts YYYY-MM-DD only and rejects impossible dates such as 2026-02-31.
export function parseIsoDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

export function parseCurrency(value: unknown) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : null;
}

export function formatDate(date: Date | null | undefined) {
  return date ? date.toISOString().slice(0, 10) : '';
}
