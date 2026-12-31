import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { ForbiddenError, UnauthorizedError } from '@/lib/auth/workspace';
import { ConflictError, InputError, isUnstorableText, NotFoundError, QuotaExceededError, UNSTORABLE_TEXT } from '@/lib/errors';
import { logger } from '@/lib/logger';

// Maps thrown errors to JSON responses without leaking internal messages.
export function errorResponse(error: unknown, logLabel: string) {
  if (error instanceof UnauthorizedError) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (error instanceof ForbiddenError) {
    return NextResponse.json({ error: error.message }, { status: 403 });
  }

  if (error instanceof InputError || error instanceof ConflictError || error instanceof NotFoundError || error instanceof QuotaExceededError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }

  if (error instanceof ZodError) {
    return NextResponse.json({ error: 'Invalid request', details: error.flatten() }, { status: 422 });
  }

  if (isUnstorableText(error)) return NextResponse.json({ error: UNSTORABLE_TEXT }, { status: 422 });

  logger.error(logLabel, error);
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}
