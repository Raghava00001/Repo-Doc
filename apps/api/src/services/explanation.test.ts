import { describe, expect, it } from "vitest";
import type { NormalizedRepoModel } from "@repo-doctor/shared";
import { analyzeRepository } from "./analyzer.js";
import { buildArchitectureExplanation, traceImportFlow } from "./explanation.js";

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

describe("data flow evidence", () => {
  it("follows real imports from the entry point into new layers, citing each import", () => {
    const steps = traceImportFlow(
      {
        "src/server.ts": ["src/config.ts", "src/routes/orders.ts"],
        "src/routes/orders.ts": ["src/services/orders.ts", "src/routes/helpers.ts"],
        "src/services/orders.ts": ["src/db/client.ts"],
        "src/routes/users.ts": ["src/services/orders.ts"],
        "src/server.test.ts": ["src/server.ts"]
      },
      ["src/server.ts"]
    );
    expect(steps.map((step) => step.file)).toEqual(["src/server.ts", "src/routes/orders.ts", "src/services/orders.ts", "src/db/client.ts"]);
    expect(steps.map((step) => step.label)).toEqual(["Entry Point", "Request Routing", "Business Logic", "Data Layer"]);
    expect(steps[2].evidence).toBe("src/routes/orders.ts imports src/services/orders.ts");
    expect(steps.every((step) => step.verified)).toBe(true);
  });

  it("marks folder-name guesses as unverified when there is no import graph", () => {
    const arch = buildArchitectureExplanation(model, analyzeRepository(model));
    const guessed = arch.dataFlow.filter((step) => step.label !== "Entry Point");
    expect(guessed.length).toBeGreaterThan(0);
    for (const step of guessed) {
      expect(step.verified).toBe(false);
      expect(step.evidence).toMatch(/Guessed from folder names/);
    }
  });
});
