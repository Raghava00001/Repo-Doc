import { describe, expect, it } from "vitest";
import type { NormalizedRepoModel } from "@repo-doctor/shared";
import { buildDependencyGraph, analyzeImpact } from "./impact.js";
import { analyzeRepository } from "./analyzer.js";

const model: NormalizedRepoModel = {
  metadata: {
    owner: "acme",
    name: "webapp",
    fullName: "acme/webapp",
    url: "https://github.com/acme/webapp",
    defaultBranch: "main",
    description: "Web application",
    stars: 50,
    forks: 10,
    lastCommitSha: "abc123"
  },
  files: [
    { path: "src/server.ts", size: 2000, extension: "ts" },
    { path: "src/routes/users.ts", size: 800, extension: "ts" },
    { path: "src/routes/orders.ts", size: 1200, extension: "ts" },
    { path: "src/services/userService.ts", size: 1500, extension: "ts" },
    { path: "src/services/orderService.ts", size: 1800, extension: "ts" },
    { path: "src/services/orderService.test.ts", size: 600, extension: "ts" },
    { path: "src/db.ts", size: 300, extension: "ts" },
    { path: "README.md", size: 500, extension: "md" },
    { path: "package.json", size: 400, extension: "json" }
  ],
  manifests: [
    {
      path: "package.json",
      ecosystem: "npm",
      dependencies: ["express"],
      devDependencies: ["vitest"]
    }
  ],
  recentCommits: [
    {
      sha: "abc123",
      message: "Fix order processing",
      author: "Dev",
      committedAt: "2026-06-01T00:00:00Z",
      filesChanged: ["src/services/orderService.ts", "src/routes/orders.ts"]
    },
    {
      sha: "def456",
      message: "Update user routes",
      author: "Dev",
      committedAt: "2026-06-02T00:00:00Z",
      filesChanged: ["src/routes/users.ts", "src/services/userService.ts", "src/server.ts"]
    }
  ]
};

describe("impact analysis", () => {
  it("builds a dependency graph from the repo model", () => {
    const graph = buildDependencyGraph(model);

    expect(graph.edges.size).toBeGreaterThan(0);
    expect(graph.reverseEdges.size).toBeGreaterThan(0);
    // orderService and orders.ts changed together
    expect(graph.coChangeMap.size).toBeGreaterThan(0);
  });

  it("produces an impact report for a target file", () => {
    const analysis = analyzeRepository(model);
    const graph = buildDependencyGraph(model);
    const report = analyzeImpact("src/services/orderService.ts", model, analysis, graph);

    expect(report.targetFile).toBe("src/services/orderService.ts");
    expect(report.breakageRisk).toBeGreaterThan(0);
    expect(report.impactRadius).toBeGreaterThan(0);
    expect(report.explanation).toContain("orderService");
    // Should find the test file nearby
    expect(report.nearbyTests.length).toBeGreaterThan(0);
    expect(report.nearbyTests[0]).toContain("test");
  });

  it("identifies related files including co-changed", () => {
    const analysis = analyzeRepository(model);
    const graph = buildDependencyGraph(model);
    const report = analyzeImpact("src/services/orderService.ts", model, analysis, graph);

    // orders.ts should appear in directDependents (via name coupling or co-change)
    const allPaths = report.directDependents.map((d) => d.path);
    expect(allPaths).toContain("src/routes/orders.ts");
  });

  it("returns low risk for isolated files", () => {
    const analysis = analyzeRepository(model);
    const graph = buildDependencyGraph(model);
    const report = analyzeImpact("src/db.ts", model, analysis, graph);

    // db.ts is small, has no detected dependents by name matching
    expect(report.breakageRisk).toBeLessThan(70);
  });
});
