import { createHash } from 'node:crypto';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_PAGES = 10;
export const MAX_FILES_PER_UPLOAD = 20;

export const ALLOWED_MIME_TYPES = ['application/pdf', 'image/png', 'image/jpeg'] as const;
export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

export function isAllowedMimeType(value: string): value is AllowedMimeType {
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(value);
}

// The declared Content-Type is never trusted: the type comes from the bytes.
export function sniffMimeType(bytes: Uint8Array): AllowedMimeType | null {
  const startsWith = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (startsWith([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf'; // %PDF-
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith([0xff, 0xd8, 0xff])) return 'image/jpeg';
  return null;
}

// Approximate PDF page count without a full parser: counts page objects
// ("/Type /Page", not "/Pages"). Good enough for a size cap; returns at least 1.
export function countPdfPages(bytes: Uint8Array) {
  const text = Buffer.from(bytes).toString('latin1');
  const matches = text.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
  return Math.max(1, matches?.length ?? 0);
}

export function sha256Hex(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}

export type FileCheck =
  | { ok: true; mimeType: AllowedMimeType; pages: number; sha256: string; sizeBytes: number }
  | { ok: false; reason: string };

export function inspectUploadedFile(bytes: Uint8Array): FileCheck {
  if (bytes.byteLength === 0) return { ok: false, reason: 'The file is empty.' };
  if (bytes.byteLength > MAX_UPLOAD_BYTES) return { ok: false, reason: 'The file is larger than 10 MB.' };

  const mimeType = sniffMimeType(bytes);
  if (!mimeType) return { ok: false, reason: 'Only PDF, PNG and JPEG files are accepted.' };

  const pages = mimeType === 'application/pdf' ? countPdfPages(bytes) : 1;
  if (pages > MAX_PDF_PAGES) return { ok: false, reason: `PDFs can have at most ${MAX_PDF_PAGES} pages.` };

  return { ok: true, mimeType, pages, sha256: sha256Hex(bytes), sizeBytes: bytes.byteLength };
}

export function safeFileName(name: string) {
  const cleaned = name.replace(/[\\/\r\n"<>]/g, '_').trim();
  return (cleaned || 'invoice').slice(0, 200);
}
