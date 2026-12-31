// What can be sent, for the extension and the website (src/lib/limits.ts).
//
// Vercel refuses a request of more than 4.5 MB before NextFlow sees it. A file
// travels as base64 text, which is a third longer: 3 MB become 4.2 MB.
export const MAX_REQUEST_BYTES = 4_300_000;
export const MAX_FILE_BYTES = 3 * 1024 * 1024;

export const FILE_TOO_BIG = 'The file must be 3 MB or smaller.';
export const TOO_BIG = 'This is too big to send. Files can be 3 MB together. Use smaller or fewer ones.';

/** Whether `body`, a text, is more than one request can carry. */
export const isTooBig = (body) => body.length > MAX_REQUEST_BYTES || (body.length * 3 > MAX_REQUEST_BYTES && new Blob([body]).size > MAX_REQUEST_BYTES);
