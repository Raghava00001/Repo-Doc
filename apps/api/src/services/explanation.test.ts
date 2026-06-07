import { describe, expect, it } from "vitest";
import type { NormalizedRepoModel } from "@repo-doctor/shared";
import { buildArchitectureExplanation } from "./explanation.js";
import { analyzeRepository } from "./analyzer.js";

const model: NormalizedRepoModel = {
  metadata: {
    owner: "acme",
    name: "webapp",
    fullName: "acme/webapp",
    url: "https://github.com/acme/webapp",
    defaultBranch: "main",
    description: "Web application platform",
    stars: 100,
    forks: 20,
    lastCommitSha: "abc123"
  },
  files: [
    { path: "README.md", size: 800, extension: "md" },
    { path: "package.json", size: 400, extension: "json" },
    { path: "src/server.ts", size: 2000, extension: "ts" },
    { path: "src/routes/users.ts", size: 800, extension: "ts" },
    { path: "src/routes/orders.ts", size: 1200, extension: "ts" },
    { path: "src/services/userService.ts", size: 1500, extension: "ts" },
    { path: "src/services/orderService.ts", size: 1800, extension: "ts" },
    { path: "src/middleware/auth.ts", size: 400, extension: "ts" },
    { path: "src/config/env.ts", size: 300, extension: "ts" },
    { path: "src/db.ts", size: 300, extension: "ts" },
    { path: "tsconfig.json", size: 200, extension: "json" }
  ],
  manifests: [
    {
      path: "package.json",
      ecosystem: "npm",
      dependencies: ["express", "prisma"],
      devDependencies: ["vitest", "typescript"]
    }
  ],
  recentCommits: [
    {
      sha: "abc123",
      message: "Fix order processing",
      author: "Dev",
      committedAt: "2026-06-01T00:00:00Z",
      filesChanged: ["src/services/orderService.ts", "src/routes/orders.ts"]
    }
  ]
};

describe("architecture explanation", () => {
  it("detects domain groups from directory structure", () => {
    const analysis = analyzeRepository(model);
    const arch = analysis.architecture;

    expect(arch.domains.length).toBeGreaterThan(0);

    const domainNames = arch.domains.map((d) => d.name.toLowerCase());
    // Should detect routes and services as separate domains
    expect(domainNames.some((n) => n.includes("route") || n.includes("api"))).toBe(true);
    expect(domainNames.some((n) => n.includes("service"))).toBe(true);
  });

  it("infers data flow steps", () => {
    const analysis = analyzeRepository(model);
    const arch = analysis.architecture;

    expect(arch.dataFlow.length).toBeGreaterThan(0);
    expect(arch.dataFlow[0].label).toBe("Entry Point");
    expect(arch.dataFlow[0].file).toContain("server.ts");
  });

  it("generates start-here and avoid-first recommendations", () => {
    const analysis = analyzeRepository(model);
    const arch = analysis.architecture;

    expect(arch.startHere.length).toBeGreaterThan(0);
    // Entry point should be in startHere
    expect(arch.startHere).toContain("src/server.ts");
  });

  it("builds a summary narrative", () => {
    const analysis = analyzeRepository(model);
    const arch = analysis.architecture;

    expect(arch.summary).toContain("acme/webapp");
    expect(arch.summary).toContain("TypeScript");
    expect(arch.summary.length).toBeGreaterThan(50);
  });

  it("builds a risk narrative", () => {
    const analysis = analyzeRepository(model);
    const arch = analysis.architecture;

    expect(arch.riskNarrative.length).toBeGreaterThan(20);
    // Should mention the debt score
    expect(arch.riskNarrative).toContain("/100");
  });
});
