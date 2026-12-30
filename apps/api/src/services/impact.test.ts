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
    // Nothing imports orderService.ts: co-changed and same-folder files are listed but not counted.
    expect(report.impactRadius).toBe(0);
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

  it("explains breakage risk as a sum of its factors, without counting dependents twice", () => {
    const analysis = analyzeRepository(model);
    const graph = buildDependencyGraph(model);
    const report = analyzeImpact("src/services/orderService.ts", model, analysis, graph);

    const labels = report.riskBreakdown!.map((factor) => factor.label);
    expect(labels).toEqual(["Recent churn", "Size", "Direct dependents", "Transitive dependents"]);
    expect(report.breakageRisk).toBe(Math.min(100, report.riskBreakdown!.reduce((sum, factor) => sum + factor.points, 0)));
    for (const factor of report.riskBreakdown!) expect(factor.points).toBeLessThanOrEqual(factor.maxPoints);
  });

  it("does not let tests inflate the radius or carry impact transitively", () => {
    const graphModel: NormalizedRepoModel = {
      ...model,
      recentCommits: [],
      files: ["src/core.ts", "src/api.ts", "src/server.ts", "src/core.test.ts", "src/helpers.test.ts"].map((path) => ({ path, size: 500, extension: "ts" })),
      importGraph: {
        "src/api.ts": ["src/core.ts"],
        "src/server.ts": ["src/api.ts"],
        "src/core.test.ts": ["src/core.ts"],
        "src/helpers.test.ts": ["src/core.test.ts"]
      }
    };
    const graph = buildDependencyGraph(graphModel);
    const report = analyzeImpact("src/core.ts", graphModel, analyzeRepository(graphModel), graph);

    expect(report.impactRadius).toBe(2); // api.ts directly, server.ts transitively
    expect(report.transitiveFiles).toEqual(["src/server.ts"]);
    expect(report.directDependents.find((edge) => edge.path === "src/core.test.ts")?.relationship).toBe("tested-by");
    expect(report.nearbyTests).toEqual(["src/core.test.ts"]);
    expect(report.graphSource).toBe("imports");
  });

  it("warns when relationships are only guessed from file names", () => {
    const report = analyzeImpact("src/db.ts", model, analyzeRepository(model), buildDependencyGraph(model));
    expect(report.graphSource).toBe("heuristic");
    expect(report.explanation).toMatch(/guessed from file names/);
  });
});

describe("JVM tests", () => {
  it("lists FooTest.java as a nearby test of Foo.java, but does not take Contest.java for a test", () => {
    const jvm: NormalizedRepoModel = {
      ...model,
      files: ["src/Foo.java", "src/FooTest.java", "src/Contest.java"].map((path) => ({ path, size: 100, extension: "java" })),
      recentCommits: [],
      importGraph: { "src/Foo.java": [], "src/FooTest.java": ["src/Foo.java"], "src/Contest.java": ["src/Foo.java"] }
    };
    const impact = analyzeImpact("src/Foo.java", jvm, { fragileModules: [] }, buildDependencyGraph(jvm));
    expect(impact.nearbyTests).toEqual(["src/FooTest.java"]);
    expect(impact.impactRadius).toBe(1);
  });
});
