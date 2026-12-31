import { act } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { TextEncoder } from 'node:util';
import { LocalTime } from '@/components/LocalTime';

// React's server part looks for these, which jsdom doesn't have.
Object.assign(globalThis, { TextEncoder, MessageChannel: class { port1 = {}; port2 = { postMessage: () => {} }; } });
const { renderToString } = jest.requireActual<typeof import('react-dom/server')>('react-dom/server.browser');

// The server runs in UTC, the person in India (BUG-14): their time has to
// replace the server's in the page that was sent.
it('shows the time zone of the person, and says UTC until it is known', async () => {
  const iso = '2026-12-30T23:23:00.000Z';
  const real = Date.prototype.toLocaleString;
  const inIndia = jest.spyOn(Date.prototype, 'toLocaleString').mockImplementation(function (this: Date, locale, options) {
    return real.call(this, locale ?? 'en-US', { timeZone: 'Asia/Kolkata', ...options });
  });
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  const times = <p><LocalTime iso={iso} /> | <LocalTime iso={iso} style="full" /> | <LocalTime iso={iso} style="date" /> | <LocalTime iso={null} /></p>;

  const page = document.createElement('div');
  page.innerHTML = renderToString(times);
  const text = () => page.textContent!.replace(/\u202f/g, ' ');
  expect(text()).toBe('Dec 30, 11:23 PM UTC | Dec 30, 2026, 11:23:00 PM UTC | Dec 30, 2026 | —');
  await act(async () => void hydrateRoot(page, times));
  expect(text()).toBe('Dec 31, 04:53 AM | Dec 31, 2026, 4:53:00 AM | Dec 31, 2026 | —');
  expect(page.querySelector('time')).toHaveAttribute('datetime', iso);
  expect(error).not.toHaveBeenCalled(); // no hydration mismatch
  inIndia.mockRestore();
  error.mockRestore();
});
