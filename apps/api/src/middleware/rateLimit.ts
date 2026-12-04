import type { NextFunction, Request, Response } from "express";
import { redis } from "../cache.js";

interface Options {
  /** Namespace for the counters, so limiters don't share buckets. */
  name: string;
  /** Window length in milliseconds. */
  windowMs: number;
  /** Requests allowed per key per window. */
  max: number;
  /** Bucket key; defaults to the authenticated user, then the client IP. */
  key?: (req: Request) => string;
}

/**
 * Fixed-window rate limiter. With Redis configured, counters are shared by every API
 * instance; if Redis is unreachable it degrades to per-process counting rather than
 * failing requests.
 */
export function rateLimit({ name, windowMs, max, key = defaultKey }: Options) {
  const memory = new Map<string, { count: number; resetAt: number }>();

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, bucket] of memory) if (bucket.resetAt <= now) memory.delete(k);
  }, windowMs);
  sweep.unref();

  function countInMemory(k: string) {
    const now = Date.now();
    let bucket = memory.get(k);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      memory.set(k, bucket);
    }
    bucket.count++;
    return { count: bucket.count, resetMs: bucket.resetAt - now };
  }

  async function countInRedis(k: string) {
    const redisKey = `rl:${name}:${k}`;
    const [[, count], [, ttl]] = (await redis!.multi().incr(redisKey).pttl(redisKey).exec()) as [[null, number], [null, number]];
    if (ttl < 0) await redis!.pexpire(redisKey, windowMs);
    return { count, resetMs: ttl < 0 ? windowMs : ttl };
  }

  return async (req: Request, res: Response, next: NextFunction) => {
    const k = key(req);
    let result: { count: number; resetMs: number };
    try {
      result = redis ? await countInRedis(k) : countInMemory(k);
    } catch {
      result = countInMemory(k);
    }

    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, max - result.count)));
    if (result.count > max) {
      res.setHeader("Retry-After", String(Math.ceil(result.resetMs / 1000)));
      return res.status(429).json({ error: "Too many requests, please slow down." });
    }
    return next();
  };
}

function defaultKey(req: Request) {
  return req.user?.id ?? req.ip ?? "unknown";
}
