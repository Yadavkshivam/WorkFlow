// Expected failures with user-safe messages. API routes map them to status
// codes in src/lib/api-errors.ts; server actions return the message.
export class InputError extends Error {
  readonly status = 422;
}

export class ConflictError extends Error {
  readonly status = 409;
}

/** What the person was looking at is not the newest version any more. */
export class ChangedElsewhereError extends ConflictError {
  constructor() {
    super('This workflow was changed somewhere else in the meantime. Reload the page and try again.');
  }
}

export class NotFoundError extends Error {
  readonly status = 404;
}

// A plan limit was reached (HTTP 402 Payment Required).
export class QuotaExceededError extends Error {
  readonly status = 402;
}

// Here rather than in auth/workspace so business modules can throw them without
// loading Clerk, which only works inside Next.js (scripts/seed-demo.ts doesn't).
export class UnauthorizedError extends Error {
  readonly status = 401;
  constructor(message = 'Unauthorized') {
    super(message);
  }
}

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(message = 'Forbidden') {
    super(message);
  }
}

/**
 * Postgres refused a text: a NUL character, or JSON with half of a character.
 * What comes in is cleaned (lib/json.ts); this is for the rest, such as an
 * address with %00 in it. Trying again never helps, so it is no server error.
 */
export function isUnstorableText(error: unknown) {
  const cause = error instanceof Error ? (error.cause as { originalCode?: unknown } | undefined) : undefined;
  return ['22021', '22P05'].includes(String(cause?.originalCode));
}
export const UNSTORABLE_TEXT = 'There is a character in it that can\'t be stored. Remove invisible characters and try again.';
