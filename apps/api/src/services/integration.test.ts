import { describe, expect, it } from "vitest";
import { parseGitHubUrl, parseManifest } from "./repoIngestion.js";
import { analyzeRepository } from "./analyzer.js";
import { generateAiReport } from "./ai.js";
import type { NormalizedRepoModel } from "@repo-doctor/shared";

describe("End-to-End Happy Path Pipeline", () => {
  it("processes a github url through ingestion simulation, deterministic analysis, and report generation", async () => {
    // 1. Ingestion / URL Parse
    const repoUrl = "https://github.com/acme/ecommerce-api";
    const { owner, repo } = parseGitHubUrl(repoUrl);
    expect(owner).toBe("acme");
    expect(repo).toBe("ecommerce-api");

    // 2. Mock model setup (Simulating octokit fetches)
    const manifestsContent = JSON.stringify({
      dependencies: {
        express: "^4.18.0",
        tailwindcss: "^3.0.0"
      }
    });

    const parsedManifest = parseManifest("package.json", manifestsContent);
    expect(parsedManifest?.ecosystem).toBe("npm");

    const model: NormalizedRepoModel = {
      metadata: {
        owner,
        name: repo,
        fullName: `${owner}/${repo}`,
        url: repoUrl,
        defaultBranch: "main",
        description: "E-commerce checkout backend",
        stars: 120,
        forks: 45,
        lastCommitSha: "sha_e2e_test_123"
      },
      files: [
        { path: "README.md", size: 500, extension: "md" },
        { path: "package.json", size: 250, extension: "json" },
        { path: "src/server.ts", size: 1800, extension: "ts" },
        { path: "src/routes/checkout.ts", size: 6000, extension: "ts" }
      ],
      manifests: parsedManifest ? [parsedManifest] : [],
      recentCommits: [
        {
          sha: "sha_e2e_test_123",
          message: "feature: add stripe integration",
          author: "Developer Alice",
          committedAt: new Date().toISOString(),
          filesChanged: ["src/routes/checkout.ts"]
        }
      ]
    };

    // 3. Analysis calculations
    const analysisResult = analyzeRepository(model);
    
    expect(analysisResult.stack.languages).toContain("TypeScript");
    expect(analysisResult.stack.frameworks).toContain("Express");
    expect(analysisResult.stack.frameworks).toContain("Tailwind CSS");
    expect(analysisResult.entryPoints).toContain("src/server.ts");
    
    // Check reading order steps
    expect(analysisResult.readingOrder.length).toBeGreaterThan(0);
    expect(analysisResult.readingOrder[0].path).toBe("README.md");

    // Check risk calculations
    expect(analysisResult.fragileModules.length).toBeGreaterThan(0);
    const fragilePaths = analysisResult.fragileModules.map(m => m.path);
    expect(fragilePaths).toContain("src/routes/checkout.ts");
    expect(analysisResult.debtScore).toBeGreaterThan(0);

    // 4. AI Summary / Fallback generation
    const aiReport = await generateAiReport(model, analysisResult);
    expect(aiReport.explanation).toContain(analysisResult.fixFirst[0].target);
    expect(aiReport.explanation).toContain("Suggested Reading");
    expect(aiReport.explanation).toContain("Recommended Action");
  });
});
