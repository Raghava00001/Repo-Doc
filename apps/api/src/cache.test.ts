import { describe, expect, it } from "vitest";
import { cache, memoryCacheSize } from "./cache.js";

// The test environment has no REDIS_URL, so this exercises the in-process cache.
describe("in-memory cache", () => {
  it("expires entries", async () => {
    await cache.set("short", { a: 1 }, 0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await cache.get("short")).toBeNull();
  });

  it("keeps at most 500 entries, dropping the oldest", async () => {
    for (let i = 0; i < 520; i++) await cache.set(`k${i}`, i);
    expect(memoryCacheSize()).toBeLessThanOrEqual(500);
    expect(await cache.get("k0")).toBeNull();
    expect(await cache.get("k519")).toBe(519);
  });
});
