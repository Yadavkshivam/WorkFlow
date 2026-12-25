import 'server-only';
import { logger } from '@/lib/logger';

export type RateLimitResult = { allowed: boolean; remaining: number; resetSeconds: number };

// Fixed-window counter. Uses Upstash Redis (REST) when configured so limits are
// shared across server instances; otherwise an in-process map, which is only
// suitable for local development and single-instance hosting.
const memory = new Map<string, { count: number; resetAt: number }>();

async function upstashIncrement(key: string, windowSeconds: number) {
  const res = await fetch(`${process.env.UPSTASH_REDIS_REST_URL}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([
      ['INCR', key],
      ['EXPIRE', key, String(windowSeconds), 'NX'],
    ]),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Upstash error ${res.status}`);
  const [incr] = (await res.json()) as [{ result: number }];
  return incr.result;
}

export async function rateLimit(name: string, id: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
  const windowStart = Math.floor(Date.now() / 1000 / windowSeconds) * windowSeconds;
  const key = `rl:${name}:${id}:${windowStart}`;
  const resetSeconds = windowStart + windowSeconds - Math.floor(Date.now() / 1000);

  let count: number;
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
    try {
      count = await upstashIncrement(key, windowSeconds);
    } catch (error) {
      // Fail open on a limiter outage rather than dropping real leads.
      logger.error('Rate limiter unavailable', error);
      return { allowed: true, remaining: limit, resetSeconds };
    }
  } else {
    const now = Date.now();
    const entry = memory.get(key);
    if (!entry || entry.resetAt <= now) {
      memory.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
      count = 1;
    } else {
      entry.count += 1;
      count = entry.count;
    }
    if (memory.size > 10_000) {
      for (const [k, v] of memory) if (v.resetAt <= now) memory.delete(k);
    }
  }

  return { allowed: count <= limit, remaining: Math.max(0, limit - count), resetSeconds };
}

export function clientIp(req: Request) {
  const forwarded = req.headers.get('x-forwarded-for');
  return forwarded?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown';
}
