# syntax=docker/dockerfile:1
# Production image for NextFlow (Next.js 16 + Prisma 7).
#   docker build -t nextflow \
#     --build-arg NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_live_... .
# NEXT_PUBLIC_* values are compiled into the browser bundle, so they are build
# arguments. Server secrets are passed at runtime only (never baked in).

ARG NODE_VERSION=22

# ── Dependencies ─────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN npm ci --legacy-peer-deps

# ── Build ────────────────────────────────────────────────────────────────
FROM deps AS build
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_CLERK_ORGANIZATIONS_ENABLED
ARG NEXT_PUBLIC_API_URL
# Written into the public pages (canonical address, link previews).
ARG APP_URL
ARG NEXT_PUBLIC_CHROME_STORE_URL
ARG NEXT_PUBLIC_LEGAL_ENTITY
ARG NEXT_PUBLIC_LEGAL_ADDRESS
ARG NEXT_PUBLIC_CONTACT_EMAIL
ARG NEXT_PUBLIC_LEGAL_JURISDICTION
ARG NEXT_PUBLIC_LEGAL_REVIEWED
# Browser error reporting; also added to the Content-Security-Policy at build time.
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_SENTRY_ENVIRONMENT
ARG NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
RUN npm run build && npm prune --omit=dev --legacy-peer-deps

# ── Runtime ──────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --from=build --chown=node:node /app/prisma.config.ts ./prisma.config.ts
COPY --from=build --chown=node:node /app/next.config.ts ./next.config.ts
# next start compiles next.config.ts at boot, and it imports the CSP builder.
COPY --from=build --chown=node:node /app/src/lib/csp.ts ./src/lib/csp.ts

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Run migrations separately (see docker-compose.yml or your deploy step), then:
CMD ["npm", "start"]
