import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";

const evalMock = vi.fn();
vi.mock("../cache.js", () => ({ redis: { eval: evalMock } }));
const { rateLimit } = await import("./rateLimit.js");

function run(limiter: ReturnType<typeof rateLimit>) {
  const headers: Record<string, string> = {};
  let status = 200;
  const res = {
    setHeader: (name: string, value: string) => (headers[name] = value),
    status: (code: number) => ((status = code), res),
    json: () => res
  } as unknown as Response;
  const next = vi.fn() as unknown as NextFunction;
  return limiter({ ip: "1.2.3.4" } as Request, res, next).then(() => ({ status, headers, next }));
}

describe("rate limiter with Redis", () => {
  it("counts and sets the expiry in one atomic script", async () => {
    evalMock.mockResolvedValueOnce([1, 60_000]);
    const { next, headers } = await run(rateLimit({ name: "t", windowMs: 60_000, max: 2 }));
    expect(evalMock).toHaveBeenCalledTimes(1);
    const [script, keys, key, windowMs] = evalMock.mock.calls[0];
    expect(script).toContain("PEXPIRE");
    expect([keys, key, windowMs]).toEqual([1, "rl:t:1.2.3.4", 60_000]);
    expect(next).toHaveBeenCalled();
    expect(headers["RateLimit-Remaining"]).toBe("1");
  });

  it("blocks over the limit with Retry-After from the key's expiry", async () => {
    evalMock.mockResolvedValueOnce([3, 12_000]);
    const { status, headers } = await run(rateLimit({ name: "t2", windowMs: 60_000, max: 2 }));
    expect(status).toBe(429);
    expect(headers["Retry-After"]).toBe("12");
  });

  it("falls back to counting in memory when Redis fails or replies oddly", async () => {
    evalMock.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(null);
    const limiter = rateLimit({ name: "t3", windowMs: 60_000, max: 1 });
    expect((await run(limiter)).status).toBe(200);
    expect((await run(limiter)).status).toBe(429);
  });
});
