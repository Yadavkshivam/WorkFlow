import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { appOrigin } from '@/lib/app-url';
import { PUBLIC_PATHS } from '@/lib/seo';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = appOrigin(await headers());
  return PUBLIC_PATHS.map((path) => ({ url: `${origin}${path === '/' ? '' : path}` }));
}
