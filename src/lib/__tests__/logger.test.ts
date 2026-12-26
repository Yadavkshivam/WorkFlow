/** @jest-environment node */
const captureException = jest.fn();
const captureMessage = jest.fn();
jest.mock('@sentry/nextjs', () => ({
  captureException: (...args: unknown[]) => captureException(...args),
  captureMessage: (...args: unknown[]) => captureMessage(...args),
  withScope: (fn: (scope: unknown) => void) => fn({ setExtras: jest.fn(), setTag: jest.fn(), setExtra: jest.fn() }),
}));

import { logger, sanitize } from '../logger';

const env = process.env as Record<string, string | undefined>;
const originalEnv = { NODE_ENV: env.NODE_ENV, LOG_LEVEL: env.LOG_LEVEL };

afterEach(() => {
  env.NODE_ENV = originalEnv.NODE_ENV;
  env.LOG_LEVEL = originalEnv.LOG_LEVEL;
  jest.restoreAllMocks();
  captureException.mockReset();
  captureMessage.mockReset();
});

describe('sanitize', () => {
  it('redacts secret-looking keys at any depth', () => {
    const out = sanitize({ apiKey: 'k', nested: { authorization: 'Bearer x', ok: 1 }, list: [{ password: 'p' }] });
    expect(out).toEqual({ apiKey: '[Redacted]', nested: { authorization: '[Redacted]', ok: 1 }, list: [{ password: '[Redacted]' }] });
  });

  it('turns errors into plain objects and survives cycles', () => {
    const cyclic: Record<string, unknown> = { name: 'a' };
    cyclic.self = cyclic;
    const out = sanitize({ err: new TypeError('boom'), cyclic }) as Record<string, any>;
    expect(out.err).toMatchObject({ name: 'TypeError', message: 'boom' });
    expect(out.cyclic.self).toBe('[Circular]');
  });
});

describe('logger', () => {
  it('writes one JSON line per entry in production, with child context', () => {
    env.NODE_ENV = 'production';
    const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
    logger.child({ workspaceId: 'ws_1' }).info('Invoice saved', { invoiceId: 'inv_1', token: 'secret' });
    const line = JSON.parse(spy.mock.calls[0][0]);
    expect(line).toMatchObject({ level: 'info', msg: 'Invoice saved', workspaceId: 'ws_1', invoiceId: 'inv_1', token: '[Redacted]' });
    expect(typeof line.time).toBe('string');
  });

  it('respects LOG_LEVEL', () => {
    env.LOG_LEVEL = 'warn';
    const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
    logger.info('hidden');
    expect(spy).not.toHaveBeenCalled();
  });

  it('reports errors to Sentry, finding the error inside a context object', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const error = new Error('db down');
    logger.error('Lead intake failed', { publicId: 'f1', error });
    expect(captureException).toHaveBeenCalledWith(error);

    logger.error('No error object here');
    expect(captureMessage).toHaveBeenCalledWith('No error object here', 'error');
  });
});
