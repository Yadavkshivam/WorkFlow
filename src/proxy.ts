import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';

// Public routes carry their own protection: webhooks verify signatures, the
// lead form and lead webhook use unguessable ids plus rate limits, and cron
// requires CRON_SECRET.
const isPublicRoute = createRouteMatcher([
  // Marketing and legal pages
  '/',
  '/pricing',
  '/docs',
  '/privacy',
  '/terms',
  '/dpa',
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/api/health(.*)',
  '/api/webhooks(.*)',
  '/f/(.*)',
  '/api/public/(.*)',
  '/api/cron/(.*)',
]);

export default clerkMiddleware(async (auth, req) => {
  if (!isPublicRoute(req)) {
    await auth.protect();
  }
});

export const config = {
  matcher: ['/((?!.*\\..*|_next).*)', '/', '/(api|trpc)(.*)'],
};
