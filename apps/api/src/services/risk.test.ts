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
