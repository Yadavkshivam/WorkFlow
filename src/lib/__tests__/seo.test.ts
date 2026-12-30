/** @jest-environment node */
import { existsSync } from 'node:fs';
import path from 'node:path';

jest.mock('server-only', () => ({}));
const mockHeaders = new Headers({ host: 'localhost:3000' });
jest.mock('next/headers', () => ({ headers: async () => mockHeaders }));

import { jsonLd, pageMetadata, PUBLIC_PATHS } from '../seo';
import { SITE } from '../site';
import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import { GET as llms } from '@/app/llms.txt/route';

describe('search and link previews', () => {
  const saved = process.env.APP_URL;
  beforeEach(() => (process.env.APP_URL = 'https://app.example.com'));
  afterAll(() => {
    if (saved === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = saved;
  });

  it('lists the public pages, which all exist', async () => {
    expect((await sitemap()).map(({ url }) => url)).toEqual(['https://app.example.com', ...PUBLIC_PATHS.slice(1).map((page) => `https://app.example.com${page}`)]);
    for (const page of PUBLIC_PATHS) expect(existsSync(path.resolve(__dirname, `../../app/(marketing)${page}/page.tsx`))).toBe(true);
    expect(await robots()).toEqual({ rules: { userAgent: '*', allow: '/', disallow: '/api/' }, sitemap: 'https://app.example.com/sitemap.xml' });
  });

  it('describes the product to assistants', async () => {
    const response = llms(new Request('http://0.0.0.0:3000/llms.txt'));
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(await response.text()).toContain('[Documentation](https://app.example.com/docs)');
  });

  it('names the address of a page only when it is known, and fits search results', () => {
    expect(pageMetadata({ title: 'Pricing', description: 'x', path: '/pricing' })).toEqual(expect.objectContaining({ title: 'Pricing', alternates: { canonical: '/pricing' } }));
    delete process.env.APP_URL;
    expect(pageMetadata({ title: 'Pricing', description: 'x', path: '/pricing' }).alternates).toBeUndefined();
    expect(SITE.title.length).toBeLessThanOrEqual(65);
    expect(SITE.description.length).toBeLessThanOrEqual(165);
  });

  it('cannot break out of the data for search engines', () => {
    expect(jsonLd({ name: '</script><script>alert(1)' })).not.toContain('<');
    expect(JSON.parse(jsonLd({ name: '</script>' }))).toEqual({ name: '</script>' });
  });
});
