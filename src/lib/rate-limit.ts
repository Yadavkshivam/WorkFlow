import 'server-only';
import { logger } from '@/lib/logger';

export type RateLimitResult = { allowed: boolean; remaining: number; resetSeconds: number };

// Fixed-window counter. Uses Upstash Redis (REST) when configured so limits are
// shared across server instances; otherwise an in-process map, which is only
// suitable for local development and single-instance hosting.
//
// Production requires Upstash: on serverless or multi-instance hosting each
// instance would keep its own counts, so the real limit would be N times higher.
// Single-instance hosts (one Docker container) can opt out with
// RATE_LIMIT_ALLOW_MEMORY=true.
export class RateLimitConfigError extends Error {}

export function assertRateLimitConfigured(env: Record<string, string | undefined> = process.env) {
  const upstash = Boolean(env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN);
  if (!upstash && env.NODE_ENV === 'production' && env.RATE_LIMIT_ALLOW_MEMORY !== 'true') {
    throw new RateLimitConfigError(
      'Rate limiting needs UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in production (or RATE_LIMIT_ALLOW_MEMORY=true on a single instance).',
    );
  }
  return upstash;
}

const memory = new Map<string, { count: number; resetAt: number }>();

async function upstashIncrement(key: string, windowSeconds: number, cost: number) {
  const res = await fetch(`${process.env.UPSTASH_REDIS_REST_URL}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([
      ['INCRBY', key, String(cost)],
      ['EXPIRE', key, String(windowSeconds), 'NX'],
    ]),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Upstash error ${res.status}`);
  const [incr] = (await res.json()) as [{ result: number }];
  return incr.result;
}

// `cost` charges several units at once (e.g. one per message in a batch).
export async function rateLimit(name: string, id: string, limit: number, windowSeconds: number, cost = 1): Promise<RateLimitResult> {
  cost = Math.max(1, Math.floor(cost));
  const windowStart = Math.floor(Date.now() / 1000 / windowSeconds) * windowSeconds;
  const key = `rl:${name}:${id}:${windowStart}`;
  const resetSeconds = windowStart + windowSeconds - Math.floor(Date.now() / 1000);

  let count: number;
  if (assertRateLimitConfigured()) {
    try {
      count = await upstashIncrement(key, windowSeconds, cost);
    } catch (error) {
      // Fail open on a limiter outage rather than dropping real leads.
      logger.error('Rate limiter unavailable', error);
      return { allowed: true, remaining: limit, resetSeconds };
    }
  } else {
    const now = Date.now();
    const entry = memory.get(key);
    if (!entry || entry.resetAt <= now) {
      memory.set(key, { count: cost, resetAt: now + windowSeconds * 1000 });
      count = cost;
    } else {
      entry.count += cost;
      count = entry.count;
    }
    if (memory.size > 10_000) {
      for (const [k, v] of memory) if (v.resetAt <= now) memory.delete(k);
    }
  }

  return { allowed: count <= limit, remaining: Math.max(0, limit - count), resetSeconds };
}

/**
 * The caller's IP for per-IP limits. The first X-Forwarded-For entry is
 * whatever the client sent, so it's never trusted: on Vercel (VERCEL is set)
 * the platform's own header is used, which anyone could send elsewhere; behind other proxies, the entry TRUSTED_PROXY_HOPS from
 * the right (default 1: the address your own proxy saw).
 */
export function clientIp(req: Request) {
  const vercel = process.env.VERCEL ? req.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() : undefined;
  if (vercel) return vercel;
  const chain = (req.headers.get('x-forwarded-for') ?? '').split(',').map((part) => part.trim()).filter(Boolean);
  const hops = Math.max(1, Number(process.env.TRUSTED_PROXY_HOPS) || 1);
  return chain[Math.max(0, chain.length - hops)] || req.headers.get('x-real-ip') || 'unknown';
}
