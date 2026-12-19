import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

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
      // Raise body size limit so Base64 image payloads don't get rejected
      bodySizeLimit: "50mb",
    },
  },

  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The app can't be framed by other sites (clickjacking)...
      {
        source: "/((?!f/).*)",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        ],
      },
      // ...except the public lead form, which customers embed on their sites.
      { source: "/f/:path*", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }] },
    ];
  },
};

export default nextConfig;
