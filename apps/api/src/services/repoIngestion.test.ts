import { describe, expect, it } from "vitest";
import { parseGitHubUrl, parseManifest } from "./repoIngestion.js";

describe("repoIngestion helpers", () => {
  describe("parseGitHubUrl", () => {
    it("parses valid GitHub URLs", () => {
      const res = parseGitHubUrl("https://github.com/acme/payments-platform");
      expect(res.owner).toBe("acme");
      expect(res.repo).toBe("payments-platform");
    });

    it("handles trailing .git and query parameters", () => {
      const res = parseGitHubUrl("https://github.com/acme/payments-platform.git?ref=main");
      expect(res.owner).toBe("acme");
      expect(res.repo).toBe("payments-platform");
    });

    it("throws on invalid URLs", () => {
      expect(() => parseGitHubUrl("https://gitlab.com/acme/payments")).toThrow();
    });
  });

  describe("parseManifest", () => {
    it("parses package.json manifests", () => {
      const content = JSON.stringify({
        dependencies: { express: "^4.18.2" },
        devDependencies: { typescript: "^5.0.0" }
      });
      const res = parseManifest("package.json", content);
      expect(res?.ecosystem).toBe("npm");
      expect(res?.dependencies).toContain("express");
      expect(res?.devDependencies).toContain("typescript");
    });

    it("parses requirements.txt manifests", () => {
      const content = `
# Requirements file
django==4.2.1
requests>=2.28
      `.trim();
      const res = parseManifest("requirements.txt", content);
      expect(res?.ecosystem).toBe("python");
      expect(res?.dependencies).toContain("django");
      expect(res?.dependencies).toContain("requests");
    });

    it("parses Cargo.toml manifests", () => {
      const content = `
[package]
name = "demo"
version = "0.1.0"

[dependencies]
serde = "1.0"
tokio = { version = "1.0", features = ["full"] }
      `.trim();
      const res = parseManifest("Cargo.toml", content);
      expect(res?.ecosystem).toBe("cargo");
      expect(res?.dependencies).toContain("serde");
      expect(res?.dependencies).toContain("tokio");
    });
  });
});
