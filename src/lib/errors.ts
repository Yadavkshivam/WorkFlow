// Expected failures with user-safe messages. API routes map them to status
// codes in src/lib/api-errors.ts; server actions return the message.
export class InputError extends Error {
  readonly status = 422;
}

export class ConflictError extends Error {
  readonly status = 409;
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
