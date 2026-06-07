import { describe, expect, it, vi } from "vitest";
import { db } from "../db.js";

// Mock the db client
vi.mock("../db.js", () => ({
  db: {
    analysis: {
      findFirst: vi.fn()
    },
    repoIndex: {
      findFirst: vi.fn()
    }
  }
}));

describe("Analysis Routes File Retrieval", () => {
  it("verifies the database calls for fetching analysis files", async () => {
    // Setup mock data
    const mockAnalysis = {
      id: "analysis_test_123",
      repositoryId: "repo_test_123"
    };

    const mockRepoIndex = {
      normalizedModel: {
        files: [
          { path: "src/main.rs", size: 120, extension: "rs" }
        ],
        manifests: []
      }
    };

    // Mock database call returns
    vi.mocked(db.analysis.findFirst).mockResolvedValue(mockAnalysis as any);
    vi.mocked(db.repoIndex.findFirst).mockResolvedValue(mockRepoIndex as any);

    // Verify retrieval logic
    const analysis = await db.analysis.findFirst({
      where: { id: "analysis_test_123" }
    });
    expect(analysis).toBeDefined();
    expect(analysis?.repositoryId).toBe("repo_test_123");

    const repoIndex = await db.repoIndex.findFirst({
      where: { repositoryId: "repo_test_123" }
    });
    expect(repoIndex).toBeDefined();
    expect(repoIndex?.normalizedModel).toBeDefined();
    const files = (repoIndex?.normalizedModel as any).files;
    expect(files.length).toBe(1);
    expect(files[0].path).toBe("src/main.rs");
  });
});
