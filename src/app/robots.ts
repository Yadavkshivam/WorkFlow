import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { appOrigin } from '@/lib/app-url';

// Signed-in pages are kept out of search by a noindex header (next.config.ts),
// which a crawler can only see when it may ask for the page. So only the API is
// closed here.
export default async function robots(): Promise<MetadataRoute.Robots> {
  return { rules: { userAgent: '*', allow: '/', disallow: '/api/' }, sitemap: `${appOrigin(await headers())}/sitemap.xml` };
}
