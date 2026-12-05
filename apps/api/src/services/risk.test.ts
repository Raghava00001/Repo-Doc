import { describe, expect, it } from "vitest";
import type { NormalizedRepoModel } from "@repo-doctor/shared";
import { buildFileSignals, detectFragileModules, riskFactors, riskForSignal, scoreTechnicalDebt } from "./risk.js";

const model: NormalizedRepoModel = {
  metadata: {
    owner: "acme",
    name: "risk-demo",
    fullName: "acme/risk-demo",
    url: "https://github.com/acme/risk-demo",
    defaultBranch: "main",
    description: null,
    stars: 0,
    forks: 0,
    lastCommitSha: "def456"
  },
  files: [
    { path: "src/largeCoordinator.ts", size: 6000, extension: "ts" },
    { path: "src/smallHelper.ts", size: 120, extension: "ts" },
    { path: "src/smallHelper.test.ts", size: 120, extension: "ts" }
  ],
  manifests: [],
  recentCommits: [
    {
      sha: "def456",
      message: "Change coordinator",
      author: "Dev",
      committedAt: "2026-06-01T00:00:00.000Z",
      filesChanged: ["src/largeCoordinator.ts"]
    },
    {
      sha: "abc123",
      message: "Change coordinator again",
      author: "Dev",
      committedAt: "2026-05-30T00:00:00.000Z",
      filesChanged: ["src/largeCoordinator.ts"]
    }
  ]
};

describe("risk scoring", () => {
  it("creates file signals from churn, size, and tests", () => {
    const signals = buildFileSignals(model);
    const coordinator = signals.find((signal) => signal.path === "src/largeCoordinator.ts");

    expect(coordinator?.churn).toBe(2);
    expect(coordinator?.hasTests).toBe(false);
  });

  it("scores fragile modules deterministically", () => {
    const modules = detectFragileModules(model);
    const debt = scoreTechnicalDebt(modules);

    expect(modules[0].path).toBe("src/largeCoordinator.ts");
    expect(debt.score).toBeGreaterThanOrEqual(35);
  });
});

describe("risk scoring with a parsed import graph", () => {
  it("counts a file as tested when a test imports it, and ignores tests in fan-in", () => {
    const graphModel: NormalizedRepoModel = {
      ...model,
      files: [
        { path: "lib/index.js", size: 4000, extension: "js" },
        { path: "lib/util.js", size: 400, extension: "js" },
        { path: "test/cors-behaviour.js", size: 400, extension: "js" }
      ],
      importGraph: {
        "lib/index.js": ["lib/util.js"],
        "lib/util.js": [],
        "test/cors-behaviour.js": ["lib/index.js"]
      }
    };

    const signals = buildFileSignals(graphModel);
    const index = signals.find((s) => s.path === "lib/index.js")!;
    const util = signals.find((s) => s.path === "lib/util.js")!;

    expect(index.hasTests).toBe(true);
    expect(index.imports).toBe(0);
    expect(util.imports).toBe(1);
    expect(signals.some((s) => s.path.startsWith("test/"))).toBe(false);
  });

  it("breaks every fragility score into capped, evidenced factors that add up", () => {
    const factors = riskFactors({ path: "src/a.ts", churn: 9, imports: 20, size: 30_000, hasTests: false, commitWindow: 30 });
    expect(factors.map((f) => [f.label, f.points])).toEqual([
      ["Recent churn", 35],
      ["Fan-in", 60],
      ["Size", 25]
    ]);
    expect(factors[0].evidence).toBe("changed in 9 of the last 30 commits");
    expect(riskForSignal({ path: "src/a.ts", churn: 9, imports: 20, size: 30_000, hasTests: false })).toBe(100);
  });

  it("does not score test coverage (it ranked bug-prone files the wrong way)", () => {
    const signal = { path: "src/a.ts", churn: 2, imports: 3, size: 4_000, hasTests: false };
    expect(riskForSignal(signal)).toBe(riskForSignal({ ...signal, hasTests: true }));
  });

  it("names the test that covers a file", () => {
    const model: NormalizedRepoModel = {
      metadata: { owner: "o", name: "r", fullName: "o/r", url: "", defaultBranch: "main", description: null, stars: 0, forks: 0, lastCommitSha: null },
      files: [
        { path: "src/big.ts", size: 9_000, extension: "ts" },
        { path: "src/a.ts", size: 100, extension: "ts" },
        { path: "src/b.ts", size: 100, extension: "ts" },
        { path: "test/integration.ts", size: 100, extension: "ts" }
      ],
      manifests: [],
      recentCommits: [],
      importGraph: { "src/a.ts": ["src/big.ts"], "src/b.ts": ["src/big.ts"], "test/integration.ts": ["src/big.ts"] }
    };
    expect(buildFileSignals(model).find((s) => s.path === "src/big.ts")?.coveredBy).toBe("test/integration.ts");
    const big = detectFragileModules(model).find((m) => m.path === "src/big.ts")!;
    expect(big.risk).toBe(big.breakdown!.reduce((sum, f) => sum + f.points, 0));
  });
});
