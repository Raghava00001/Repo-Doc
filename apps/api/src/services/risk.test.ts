import { describe, expect, it } from "vitest";
import type { NormalizedRepoModel } from "@repo-doctor/shared";
import { buildFileSignals, detectFragileModules, scoreTechnicalDebt } from "./risk.js";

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
    { path: "src/largeCoordinator.ts", size: 4000, extension: "ts" },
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
    }
  ]
};

describe("risk scoring", () => {
  it("creates file signals from churn, size, and tests", () => {
    const signals = buildFileSignals(model);
    const coordinator = signals.find((signal) => signal.path === "src/largeCoordinator.ts");

    expect(coordinator?.churn).toBe(1);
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
});
