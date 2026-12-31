import { ZodError } from 'zod';
import { ForbiddenError, UnauthorizedError } from '@/lib/auth/workspace';
import { ConflictError, InputError, isUnstorableText, NotFoundError, QuotaExceededError, UNSTORABLE_TEXT } from '@/lib/errors';
import { logger } from '@/lib/logger';

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

// Server actions return expected failures as messages instead of throwing,
// so the form can show them; unexpected errors are logged and kept generic.
export function actionError(error: unknown, logLabel: string): { ok: false; error: string } {
  if (error instanceof InputError || error instanceof ConflictError || error instanceof NotFoundError || error instanceof ForbiddenError || error instanceof QuotaExceededError) {
    return { ok: false, error: error.message };
  }
  if (error instanceof UnauthorizedError) return { ok: false, error: 'Please sign in again.' };
  if (error instanceof ZodError) return { ok: false, error: 'Some fields are invalid.' };
  if (isUnstorableText(error)) return { ok: false, error: UNSTORABLE_TEXT };
  logger.error(logLabel, error);
  return { ok: false, error: 'Something went wrong. Please try again.' };
}
