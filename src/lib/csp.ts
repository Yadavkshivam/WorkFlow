// Content-Security-Policy for every page. Kept free of Next.js imports so
// next.config.ts can use it and it can be unit tested.
//
// Scripts allow 'unsafe-inline' because Next.js injects inline bootstrap
// scripts and the app pages are statically optimised (a nonce would force every
// page to render per request). The policy still blocks the big risks: no
// plugins (object-src), no <base> hijacking, forms only post to us or Stripe,
// and the browser can only talk to the hosts listed here, which limits what an
// injected script could send anywhere.

export type CspOptions = {
  isDev: boolean;
  clerkPublishableKey?: string;
  sentryDsn?: string;
};

// Clerk publishable keys encode the Frontend API host: pk_test_<base64("host$")>.
export function clerkFrontendHost(publishableKey?: string): string | null {
  const encoded = publishableKey?.split('_')[2];
  if (!encoded) return null;
  try {
    const host = Buffer.from(encoded, 'base64').toString('utf8').replace(/\$$/, '');
    return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) ? `https://${host}` : null;
  } catch {
    return null;
  }
}

function sentryOrigin(dsn?: string): string | null {
  if (!dsn) return null;
  try {
    return new URL(dsn).origin;
  } catch {
    return null;
  }
}

export function buildCsp({ isDev, clerkPublishableKey, sentryDsn }: CspOptions): string {
  const clerk = clerkFrontendHost(clerkPublishableKey);
  const sentry = sentryOrigin(sentryDsn);
  const r2 = 'https://*.r2.cloudflarestorage.com';
  const turnstile = 'https://challenges.cloudflare.com';
  // Clerk's bot protection and SDK telemetry are served from fixed hosts.
  // (the bot check probes *.client.protect.clerk.com on several ports).
  const clerkProtect = 'https://*.protect.clerk.com:*';
  const clerkTelemetry = 'https://clerk-telemetry.com';
  const list = (...items: (string | null | false)[]) => items.filter(Boolean).join(' ');

  const directives: Record<string, string> = {
    'default-src': "'self'",
    // 'unsafe-eval' only in development (React refresh / webpack dev runtime).
    'script-src': list("'self'", "'unsafe-inline'", isDev && "'unsafe-eval'", clerk, clerkProtect, turnstile),
    'style-src': "'self' 'unsafe-inline'",
    // Workflow nodes show user-supplied images by URL and as data/blob URLs.
    'img-src': "'self' data: blob: https:",
    'font-src': "'self' data:",
    // Browser uploads go straight to R2 with presigned URLs.
    'connect-src': list("'self'", clerk, clerkProtect, clerkTelemetry, r2, sentry, isDev && 'ws: wss:'),
    // Invoice documents are previewed from presigned R2 URLs.
    'frame-src': list("'self'", r2, clerk, turnstile),
    'worker-src': "'self' blob:",
    'object-src': "'none'",
    'base-uri': "'self'",
    'form-action': "'self' https://checkout.stripe.com https://billing.stripe.com",
    'manifest-src': "'self'",
  };
  if (!isDev) directives['upgrade-insecure-requests'] = '';

  return Object.entries(directives)
    .map(([name, value]) => (value ? `${name} ${value}` : name))
    .join('; ');
}
