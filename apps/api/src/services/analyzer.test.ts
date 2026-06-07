import { describe, expect, it } from "vitest";
import type { NormalizedRepoModel } from "@repo-doctor/shared";
import { analyzeRepository, detectStack } from "./analyzer.js";

const model: NormalizedRepoModel = {
  metadata: {
    owner: "acme",
    name: "payments",
    fullName: "acme/payments",
    url: "https://github.com/acme/payments",
    defaultBranch: "main",
    description: "Payments service",
    stars: 10,
    forks: 2,
    lastCommitSha: "abc123"
  },
  files: [
    { path: "README.md", size: 1200, extension: "md" },
    { path: "package.json", size: 900, extension: "json" },
    { path: "src/server.ts", size: 2400, extension: "ts" },
    { path: "src/services/payments.ts", size: 900, extension: "ts" },
    { path: "src/services/payments.test.ts", size: 400, extension: "ts" }
  ],
  manifests: [
    {
      path: "package.json",
      ecosystem: "npm",
      dependencies: ["express", "react", "pg"],
      devDependencies: ["typescript", "vitest"]
    }
  ],
  recentCommits: [
    {
      sha: "abc123",
      message: "Update payments service",
      author: "Dev",
      committedAt: "2026-06-01T00:00:00.000Z",
      filesChanged: ["src/server.ts", "src/services/payments.ts"]
    }
  ]
};

describe("analyzer", () => {
  it("detects stack from manifests and files", () => {
    const stack = detectStack(model);

    expect(stack.languages).toContain("TypeScript");
    expect(stack.frameworks).toEqual(expect.arrayContaining(["Express", "React"]));
    expect(stack.databases).toContain("PostgreSQL");
  });

  it("builds action-first analysis", () => {
    const analysis = analyzeRepository(model);

    expect(analysis.entryPoints).toContain("src/server.ts");
    expect(analysis.readFirst[0].target).toBe("README.md");
    expect(analysis.fixFirst.length).toBeGreaterThan(0);
    expect(analysis.projectSummary).toContain("acme/payments");
  });
});

