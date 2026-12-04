import { loadEnvConfig } from '@next/env';
import { defineConfig } from 'prisma/config';

// Same .env / .env.local loading as Next.js and src/lib/db.ts.
loadEnvConfig(process.cwd());

// Prisma 7 reads the connection string from config rather than schema.prisma.
// `prisma generate` (and therefore `npm run build`) works without DATABASE_URL;
// migrate commands need it set.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});
