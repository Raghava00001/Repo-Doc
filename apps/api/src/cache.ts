import { Redis } from "ioredis";
import { env } from "./config/env.js";
import { logger } from "./logger.js";

/** Most entries the in-process cache keeps; the oldest are dropped first. */
const MEMORY_CACHE_MAX_ENTRIES = 500;

const memoryCache = new Map<string, { value: string; expiresAt: number }>();

export const redis = env.REDIS_URL ? new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 }) : null;

// Without a listener ioredis reports every failed reconnect as an unhandled error event.
// Callers already fall back to memory, so log the outage once per minute, not per attempt.
let lastRedisErrorLog = 0;
redis?.on("error", (err: Error) => {
  if (Date.now() - lastRedisErrorLog < 60_000) return;
  lastRedisErrorLog = Date.now();
  logger.warn({ err: err.message }, "redis unavailable; using the in-memory cache");
});

function readMemory(key: string): string | null {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    memoryCache.delete(key);
    return null;
  }
  return entry.value;
}

function writeMemory(key: string, value: string, ttlSeconds: number) {
  memoryCache.delete(key); // re-insert so Map order tracks recency
  memoryCache.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  while (memoryCache.size > MEMORY_CACHE_MAX_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest === undefined) break;
    memoryCache.delete(oldest);
  }
}

function parse<T>(raw: string | null): T | null {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export const cache = {
  async get<T>(key: string): Promise<T | null> {
    if (redis) {
      try {
        return parse<T>(await redis.get(key));
      } catch {
        // Redis is down: use the copy kept in memory.
      }
    }
    return parse<T>(readMemory(key));
  },
  async set<T>(key: string, value: T, ttlSeconds = 300): Promise<void> {
    const raw = JSON.stringify(value);
    if (redis) {
      try {
        await redis.set(key, raw, "EX", ttlSeconds);
      } catch {
        // Redis is down: the memory copy below serves reads until it returns.
      }
    }
    writeMemory(key, raw, ttlSeconds);
  },
  async del(key: string): Promise<void> {
    memoryCache.delete(key);
    if (redis) {
      try {
        await redis.del(key);
      } catch {
        // Redis down: the memory copy is already gone and Redis entries expire on their own.
      }
    }
  },
  async ping(): Promise<boolean> {
    if (!redis) return false;
    let timer: NodeJS.Timeout | undefined;
    try {
      // A short timeout, so a health check does not hang while Redis is offline.
      const pong = await Promise.race([
        redis.ping(),
        new Promise<string>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Timeout")), 1000);
        })
      ]);
      return pong === "PONG";
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
};

/** For tests: how many entries the in-process cache holds. */
export function memoryCacheSize() {
  return memoryCache.size;
}
