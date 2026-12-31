import type { NextConfig } from "next";
import { buildCsp } from "./src/lib/csp";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const contentSecurityPolicy = buildCsp({
  isDev: process.env.NODE_ENV !== "production",
  clerkPublishableKey: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
  sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
});

// CSP_REPORT_ONLY=true sends the policy as Content-Security-Policy-Report-Only:
// the browser logs violations but blocks nothing. A rollback switch if a new
// third-party host breaks a page in production. frame-ancestors is ignored in
// report-only mode, so it is then sent as its own enforced header.
function cspHeaders(frameAncestors: string, policy = contentSecurityPolicy) {
  if (process.env.CSP_REPORT_ONLY === "true") {
    return [
      { key: "Content-Security-Policy", value: `frame-ancestors ${frameAncestors}` },
      { key: "Content-Security-Policy-Report-Only", value: policy },
    ];
  }
  return [{ key: "Content-Security-Policy", value: `${policy}; frame-ancestors ${frameAncestors}` }];
}

const nextConfig: NextConfig = {
  // Tell Next.js/Turbopack NOT to bundle sharp (native binary — must run in Node)
  serverExternalPackages: ["sharp"],

  // Production builds skip webpack's on-disk cache (~390 MB in .next/cache).
  // The deploy host has a small disk quota and never reuses the cache.
  webpack: (config, { dev }) => {
    if (!dev) config.cache = false;
    return config;
  },

  experimental: {
    serverActions: {
      // A little over MAX_REQUEST_BYTES (chrome-extension/limits.js), which the
      // browser checks first and says in words.
      bodySizeLimit: "4.5mb",
    },
  },

  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Only the public pages belong in search results.
      { source: "/:area(w|workflow|dashboard|create|connect|f|api|sign-in|sign-up)/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      // The app can't be framed by other sites (clickjacking)...
      { source: "/((?!f/).*)", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }, ...cspHeaders("'self'")] },
      // ...except the public lead form, which customers embed on their sites.
      { source: "/f/:path*", headers: cspHeaders("*") },
      // Connecting the Chrome extension: no framing at all, nothing in Referer for others,
      // and the form may end at the extension's own address (chromiumapp.org).
      {
        source: "/connect/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "same-origin" },
          ...cspHeaders("'none'", contentSecurityPolicy.replace("form-action 'self'", "form-action 'self' https://*.chromiumapp.org")),
        ],
      },
    ];
  },
};

export default nextConfig;
