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
 * Count one request and make sure the key expires, in one atomic step. Sending INCR and then
 * PEXPIRE separately could leave a key with no expiry if the second call failed, and that
 * client would stay blocked forever.
 */
const INCREMENT_WITH_WINDOW = `
local count = redis.call("INCR", KEYS[1])
local ttl = redis.call("PTTL", KEYS[1])
if ttl < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { count, ttl }`;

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
    const result = await redis!.eval(INCREMENT_WITH_WINDOW, 1, `rl:${name}:${k}`, windowMs);
    if (!Array.isArray(result) || typeof result[0] !== "number" || typeof result[1] !== "number") {
      throw new Error("unexpected rate-limit reply from Redis");
    }
    return { count: result[0], resetMs: result[1] };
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
