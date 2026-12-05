import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import jwt from "jsonwebtoken";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { NormalizedRepoModel } from "@repo-doctor/shared";

vi.mock("../db.js", () => ({
  db: {
    analysis: { findFirst: vi.fn() },
    repoIndex: { findFirst: vi.fn(), findUnique: vi.fn() },
    $queryRaw: vi.fn()
  }
}));

const { db } = await import("../db.js");
const { createApp } = await import("../app.js");
const { env } = await import("../config/env.js");
const { clearGraphCache } = await import("../services/graphCache.js");

const model: NormalizedRepoModel = {
  metadata: {
    owner: "acme",
    name: "shop",
    fullName: "acme/shop",
    url: "https://github.com/acme/shop",
    defaultBranch: "main",
    description: null,
    stars: 0,
    forks: 0,
    lastCommitSha: "abc"
  },
  files: [
    { path: "src/server.ts", size: 900, extension: "ts" },
    { path: "src/routes/orders.ts", size: 900, extension: "ts" },
    { path: "src/services/pricing.ts", size: 900, extension: "ts" },
    { path: "src/services/pricing.test.ts", size: 300, extension: "ts" }
  ],
  manifests: [],
  recentCommits: [],
  importGraph: {
    "src/server.ts": ["src/routes/orders.ts"],
    "src/routes/orders.ts": ["src/services/pricing.ts"],
    "src/services/pricing.ts": [],
    "src/services/pricing.test.ts": ["src/services/pricing.ts"]
  }
};

const analysisRow = {
  id: "an_1",
  repositoryId: "repo_1",
  projectSummary: "",
  stack: {},
  entryPoints: [],
  readingOrder: [],
  fragileModules: [],
  debtScore: 10,
  debtBand: "healthy",
  readFirst: [],
  fixFirst: [],
  aiExplanation: "",
  architecture: null,
  createdAt: new Date("2026-01-01T00:00:00Z")
};

let server: Server;
let baseUrl: string;
const token = (id = "user_1") => jwt.sign({ id, email: `${id}@example.com`, role: "member" }, env.JWT_SECRET);

async function call(path: string, init: RequestInit & { auth?: string | null } = {}) {
  const { auth = token(), ...rest } = init;
  const response = await fetch(`${baseUrl}${path}`, {
    ...rest,
    headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }
  });
  return { status: response.status, body: await response.json() };
}

beforeAll(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  vi.mocked(db.analysis.findFirst).mockReset();
  vi.mocked(db.repoIndex.findFirst).mockReset();
  vi.mocked(db.repoIndex.findUnique).mockReset();
  clearGraphCache();
});

describe("analysis routes", () => {
  it("rejects requests without a token", async () => {
    const res = await call("/analysis/an_1", { auth: null });
    expect(res.status).toBe(401);
  });

  it("rejects tokens signed with another secret", async () => {
    const forged = jwt.sign({ id: "user_1", email: "x@example.com", role: "admin" }, "not-the-secret");
    const res = await call("/analysis/an_1", { auth: forged });
    expect(res.status).toBe(401);
  });

  it("scopes analysis lookups to the caller", async () => {
    vi.mocked(db.analysis.findFirst).mockResolvedValue(null);
    const res = await call("/analysis/an_1", { auth: token("intruder") });

    expect(res.status).toBe(404);
    expect(vi.mocked(db.analysis.findFirst).mock.calls[0][0]).toEqual({
      where: { id: "an_1", repository: { ownerId: "intruder" } }
    });
  });

  it("returns 400 for an invalid body instead of hanging", async () => {
    const res = await call("/analysis/an_1/impact", { method: "POST", body: JSON.stringify({}) });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/filePath/);
  });

  it("reads the index the analysis was computed from, not the newest one", async () => {
    vi.mocked(db.analysis.findFirst).mockResolvedValue({ ...analysisRow, repoIndexId: "idx_old" } as never);
    vi.mocked(db.repoIndex.findUnique).mockResolvedValue({ id: "idx_old", normalizedModel: model } as never);

    const response = await call("/analysis/an_1/impact", { method: "POST", body: JSON.stringify({ filePath: "src/services/pricing.ts" }) });

    expect(response.status).toBe(200);
    expect(vi.mocked(db.repoIndex.findUnique).mock.calls[0][0]).toEqual({ where: { id: "idx_old" } });
    expect(db.repoIndex.findFirst).not.toHaveBeenCalled();
  });

  it("falls back to the newest index no newer than an unlinked analysis", async () => {
    const createdAt = new Date("2026-11-01T00:00:00Z");
    vi.mocked(db.analysis.findFirst).mockResolvedValue({ ...analysisRow, repoIndexId: null, createdAt } as never);
    vi.mocked(db.repoIndex.findFirst).mockResolvedValue({ id: "idx_legacy", normalizedModel: model } as never);

    await call("/analysis/an_1/impact", { method: "POST", body: JSON.stringify({ filePath: "src/services/pricing.ts" }) });

    expect(vi.mocked(db.repoIndex.findFirst).mock.calls[0][0]).toEqual({
      where: { repositoryId: "repo_1", createdAt: { lte: createdAt } },
      orderBy: { createdAt: "desc" }
    });
  });

  it("computes impact from the parsed import graph, transitively", async () => {
    vi.mocked(db.analysis.findFirst).mockResolvedValue(analysisRow as never);
    vi.mocked(db.repoIndex.findFirst).mockResolvedValue({ id: "idx_1", normalizedModel: model } as never);

    const res = await call("/analysis/an_1/impact", {
      method: "POST",
      body: JSON.stringify({ filePath: "src/services/pricing.ts" })
    });

    expect(res.status).toBe(200);
    expect(res.body.graphSource).toBe("imports");
    const importedBy = res.body.impact.directDependents
      .filter((edge: { relationship: string }) => edge.relationship === "imported-by")
      .map((edge: { path: string }) => edge.path)
      .sort();
    expect(importedBy).toEqual(["src/routes/orders.ts"]);
    const testedBy = res.body.impact.directDependents.filter((edge: { relationship: string }) => edge.relationship === "tested-by");
    expect(testedBy.map((edge: { path: string }) => edge.path)).toEqual(["src/services/pricing.test.ts"]);
    expect(res.body.impact.impactRadius).toBe(2);
    expect(res.body.impact.riskBreakdown.map((factor: { label: string }) => factor.label)).toContain("Direct dependents");
    expect(res.body.impact.transitiveFiles).toEqual(["src/server.ts"]);
    expect(res.body.impact.nearbyTests).toEqual(["src/services/pricing.test.ts"]);
  });

  it("returns 404 for a file that is not in the index", async () => {
    vi.mocked(db.analysis.findFirst).mockResolvedValue(analysisRow as never);
    vi.mocked(db.repoIndex.findFirst).mockResolvedValue({ id: "idx_1", normalizedModel: model } as never);

    const res = await call("/analysis/an_1/impact", { method: "POST", body: JSON.stringify({ filePath: "nope.ts" }) });
    expect(res.status).toBe(404);
  });

  it("reuses the prepared graph across impact requests", async () => {
    vi.mocked(db.analysis.findFirst).mockResolvedValue(analysisRow as never);
    const index = { id: "idx_1", normalizedModel: model };
    const modelGetter = vi.fn(() => model);
    Object.defineProperty(index, "normalizedModel", { get: modelGetter });
    vi.mocked(db.repoIndex.findFirst).mockResolvedValue(index as never);

    for (const filePath of ["src/server.ts", "src/routes/orders.ts"]) {
      const res = await call("/analysis/an_1/impact", { method: "POST", body: JSON.stringify({ filePath }) });
      expect(res.status).toBe(200);
    }
    expect(modelGetter).toHaveBeenCalledTimes(1);
  });

  it("returns 404 JSON for unknown routes", async () => {
    const res = await call("/nope");
    expect(res.status).toBe(404);
  });
});

describe("repository routes", () => {
  it("never serves another user's cached analysis", async () => {
    vi.mocked(db.analysis.findFirst).mockResolvedValueOnce(analysisRow as never);
    const owner = await call("/repositories/repo_cache/latest-analysis", { auth: token("owner") });
    expect(owner.status).toBe(200);

    // The owner's response is now cached; a different user must still go through the ownership query.
    vi.mocked(db.analysis.findFirst).mockResolvedValueOnce(null);
    const intruder = await call("/repositories/repo_cache/latest-analysis", { auth: token("intruder") });
    expect(intruder.status).toBe(404);
  });
});
