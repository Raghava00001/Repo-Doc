import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchImpact, getCurrentUser, login, UnauthorizedError } from "./api";

function mockFetch(status: number, body: unknown) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("api client", () => {
  it("sends the session cookie and the CSRF header, never a bearer token", async () => {
    const spy = mockFetch(200, { impact: {} });
    await fetchImpact("an_1", "src/a.ts");

    const [url, init] = spy.mock.calls[0];
    expect(String(url)).toMatch(/\/analysis\/an_1\/impact$/);
    expect(init?.credentials).toBe("include");
    expect(init?.headers).toMatchObject({ "X-Requested-With": "repo-doctor" });
    expect(init?.headers).not.toHaveProperty("Authorization");
  });

  it("raises UnauthorizedError for an expired session", async () => {
    mockFetch(401, { error: "Session expired or invalid" });
    await expect(fetchImpact("an_1", "src/a.ts")).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("reports a wrong password as a normal error, not an expired session", async () => {
    mockFetch(401, { error: "Invalid email or password" });
    const error = await login("a@example.com", "nope-nope").catch((e) => e);
    expect(error).not.toBeInstanceOf(UnauthorizedError);
    expect(error.message).toBe("Invalid email or password");
  });

  it("treats a missing session as signed out", async () => {
    mockFetch(401, { error: "Not signed in" });
    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("explains when the API is unreachable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(getCurrentUser()).rejects.toThrow(/Cannot reach the Repo Doctor API/);
  });
});

describe("demo score breakdowns", () => {
  it("follow the API's weights and add up to the score shown", async () => {
    const { DEMO_REPOS, buildDemoImpact, demoRiskBreakdown } = await import("./demos");
    const perUnit: Record<string, number> = { "Recent churn": 7, "Fan-in": 4, "Direct dependents": 8, "Transitive dependents": 2 };
    const check = (factors: { label: string; points: number; maxPoints: number }[], total: number) => {
      expect(factors.reduce((sum, f) => sum + f.points, 0)).toBe(total);
      for (const f of factors) {
        expect(f.points).toBeGreaterThanOrEqual(0);
        expect(f.points).toBeLessThanOrEqual(f.maxPoints);
        if (perUnit[f.label]) expect(f.points % perUnit[f.label]).toBe(0);
      }
    };
    for (const risk of [20, 42, 58, 76, 84, 100]) check(demoRiskBreakdown(risk), risk);
    for (const demo of DEMO_REPOS) {
      for (const module of demo.analysis.fragileModules) check(module.breakdown!, module.risk);
      const impact = buildDemoImpact(demo.files[0]?.path ?? "a.ts", demo.analysis.id);
      check(impact.riskBreakdown!, impact.breakageRisk);
    }
  });
});
