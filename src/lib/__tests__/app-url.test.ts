/** @jest-environment node */
jest.mock('server-only', () => ({}));
import { appOrigin } from '../app-url';

describe('appOrigin', () => {
  const saved = process.env.APP_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = saved;
  });
  const origin = (headers: Record<string, string>) => appOrigin(new Headers(headers), 'http://0.0.0.0:3000/api/x');

  it('is APP_URL when that is set, whatever the request says', () => {
    process.env.APP_URL = 'https://app.example.com/';
    expect(origin({ host: '0.0.0.0:3000', 'x-forwarded-host': 'other.example' })).toBe('https://app.example.com');
  });

  it('otherwise follows the proxy, then the address that was called', () => {
    delete process.env.APP_URL;
    expect(origin({ host: '10.0.0.5:3000', 'x-forwarded-host': 'app.example.com, inner', 'x-forwarded-proto': 'https,http' })).toBe('https://app.example.com');
    expect(origin({ host: 'app.example.com' })).toBe('https://app.example.com');
    expect(origin({ host: 'localhost:3300' })).toBe('http://localhost:3300');
    expect(origin({})).toBe('http://0.0.0.0:3000');
  });
});
