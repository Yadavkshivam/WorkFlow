import 'server-only';
import { loadEnvConfig } from '@next/env';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

loadEnvConfig(process.cwd());

function getDatabaseUrl() {
  let connectionString = process.env.DATABASE_URL?.trim();

  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not configured. Add the Neon owner connection string to .env.local or .env; localhost fallback is intentionally disabled."
    );
  }

  const isLocal = /localhost|127\.0\.0\.1|\[::1\]/i.test(connectionString);

  // ALLOW_LOCAL_DATABASE=true is for CI, which runs a production build
  // against its own throwaway Postgres. Never set it on a real deployment.
  if (isLocal && process.env.NODE_ENV === 'production' && process.env.ALLOW_LOCAL_DATABASE !== 'true') {
    throw new Error(
      "DATABASE_URL points to localhost. Production requires the Neon owner connection string for Prisma."
    );
  }

  // Local development and integration tests may use a local Postgres without TLS.
  if (isLocal) {
    if (!connectionString.includes('sslmode=')) {
      connectionString += `${connectionString.includes('?') ? '&' : '?'}sslmode=disable`;
    }
    process.env.DATABASE_URL = connectionString;
    return connectionString;
  }

  connectionString = connectionString.replace('sslmode=require', 'sslmode=verify-full');
  if (!connectionString.includes('sslmode=')) {
    connectionString += `${connectionString.includes('?') ? '&' : '?'}sslmode=verify-full`;
  }

  process.env.DATABASE_URL = connectionString;
  return connectionString;
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createPrismaClient() {
  const connectionString = getDatabaseUrl();

  const pool = new Pool({
    connectionString,
    ssl: connectionString.includes("sslmode=disable")
      ? undefined
      : { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    // Idle connections don't keep short-lived processes (tests, scripts) alive.
    allowExitOnIdle: true,
  });

  const adapter = new PrismaPg(pool);
  return new PrismaClient({ adapter });
}

function getPrismaClient() {
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = createPrismaClient();
  }

  return globalForPrisma.prisma;
}

// Lazily initialize Prisma so Next.js can import routes during build without
// requiring a live DATABASE_URL. Runtime database access still validates envs.
export const db = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const client = getPrismaClient();
    const value = Reflect.get(client, prop, receiver);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});
