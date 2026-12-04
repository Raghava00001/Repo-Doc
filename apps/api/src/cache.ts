import { Redis } from "ioredis";
import { env } from "./config/env.js";

const memoryCache = new Map<string, { value: string; expiresAt: number }>();
export const redis = env.REDIS_URL ? new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 }) : null;

export const cache = {
  async get<T>(key: string): Promise<T | null> {
    try {
      const raw = redis ? await redis.get(key) : memoryCache.get(key)?.value;
      if (!raw) return null;
      const entry = memoryCache.get(key);
      if (!redis && entry && entry.expiresAt < Date.now()) {
        memoryCache.delete(key);
        return null;
      }
      return JSON.parse(raw) as T;
    } catch {
      // In case Redis is down or parsing fails, fallback to memory
      const entry = memoryCache.get(key);
      if (entry && entry.expiresAt >= Date.now()) {
        return JSON.parse(entry.value) as T;
      }
      return null;
    }
  },
  async set<T>(key: string, value: T, ttlSeconds = 300): Promise<void> {
    const raw = JSON.stringify(value);
    if (redis) {
      try {
        await redis.set(key, raw, "EX", ttlSeconds);
      } catch {
        // Redis is down, we will fallback to in-memory cache
      }
    }
    // Always keep an in-memory copy as fallback
    memoryCache.set(key, { value: raw, expiresAt: Date.now() + ttlSeconds * 1000 });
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
    try {
      // Set a quick timeout for ping to avoid hanging if Redis is offline
      const pong = await Promise.race([
        redis.ping(),
        new Promise<string>((_, reject) => setTimeout(() => reject(new Error("Timeout")), 1000))
      ]);
      return pong === "PONG";
    } catch {
      return false;
    }
  }
};

