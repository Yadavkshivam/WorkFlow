import type { Metadata } from 'next';
import { SITE } from './site';

/**
 * Title, description, link preview and address of a public page. Without
 * APP_URL the page names no address: a wrong one would take it out of search.
 */
export function pageMetadata({ title, description, path }: { title: string; description: string; path: string }): Metadata {
  const home = path === '/';
  // A page with its own openGraph does not inherit app/opengraph-image.png.
  const images = process.env.APP_URL ? [{ url: '/opengraph-image.png', width: 1200, height: 630, alt: 'A note with + 40 and - 60 becomes a tool that answers: total -20' }] : undefined;
  return {
    title: home ? { absolute: title } : title,
    description,
    alternates: process.env.APP_URL ? { canonical: path } : undefined,
    openGraph: { type: 'website', siteName: SITE.name, title, description, url: process.env.APP_URL ? path : undefined, locale: 'en_US', images },
    twitter: { card: 'summary_large_image', title, description, images },
  };
}

/** Public pages for sitemap.xml. */
export const PUBLIC_PATHS = ['/', '/pricing', '/docs', '/privacy', '/terms', '/dpa'];

/** The page as search engines and AI assistants read it. */
export const jsonLd = (data: object) => JSON.stringify(data).replace(/</g, '\\u003c');
