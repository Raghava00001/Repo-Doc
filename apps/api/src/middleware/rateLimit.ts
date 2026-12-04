import type { NextFunction, Request, Response } from "express";

interface Options {
  /** Window length in milliseconds. */
  windowMs: number;
  /** Requests allowed per key per window. */
  max: number;
  /** Bucket key; defaults to the authenticated user, then the client IP. */
  key?: (req: Request) => string;
}

/**
 * Fixed-window, in-process rate limiter. Good enough for a single API instance; put
 * a shared store (Redis) behind it before running several replicas.
 */
export function rateLimit({ windowMs, max, key = defaultKey }: Options) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, bucket] of hits) if (bucket.resetAt <= now) hits.delete(k);
  }, windowMs);
  sweep.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const k = key(req);
    let bucket = hits.get(k);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      hits.set(k, bucket);
    }
    bucket.count++;

    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, max - bucket.count)));
    if (bucket.count > max) {
      res.setHeader("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
      return res.status(429).json({ error: "Too many requests, please slow down." });
    }
    return next();
  };
}

function defaultKey(req: Request) {
  return req.user?.id ?? req.ip ?? "unknown";
}
