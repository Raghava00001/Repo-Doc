import { describe, expect, it } from "vitest";
import type { NormalizedRepoModel } from "@repo-doctor/shared";
import { generateAiReport, fallbackReport } from "./ai.js";
import type { DeterministicAnalysis } from "./analyzer.js";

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
    { path: "package.json", size: 900, extension: "json" }
  ],
  manifests: [
    {
      path: "package.json",
      ecosystem: "npm",
      dependencies: ["express"],
      devDependencies: []
    }
  ],
  recentCommits: []
};

const analysis: DeterministicAnalysis = {
  projectSummary: "acme/payments is an Express project",
  stack: {
    languages: ["TypeScript"],
    frameworks: ["Express"],
    packageManagers: ["npm"],
    databases: [],
    confidence: 80
  },
  entryPoints: ["src/server.ts"],
  readingOrder: [
    { order: 1, title: "Orientation", path: "README.md", why: "Start with the README file." }
  ],
  fragileModules: [],
  debtScore: 20,
  debtBand: "healthy",
  readFirst: [
    { title: "Start here", target: "README.md", reason: "Orient yourself with the repository structure.", priority: "now" }
  ],
  fixFirst: [
    { title: "Fix first", target: "src/server.ts", reason: "refactor to reduce complexity.", priority: "now" }
  ],
  architecture: {
    summary: "Mock system architecture.",
    domains: [],
    dataFlow: [],
    startHere: [],
    avoidFirst: [],
    riskNarrative: ""
  }
};

describe("AI Report Service", () => {
  it("creates a deterministic fallback report when no keys are defined", async () => {
    const report = await generateAiReport(model, analysis);
    expect(report.explanation).toContain("acme/payments");
    expect(report.explanation).toContain("README.md");
    expect(report.explanation).toContain("src/server.ts");
    expect(report.explanation).toContain("20/100");
  });

  it("builds a fallback report containing suggested actions", () => {
    const report = fallbackReport(model, analysis);
    expect(report.explanation).toContain("Suggested Reading");
    expect(report.explanation).toContain("Recommended Action");
  });
});
