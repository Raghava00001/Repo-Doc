import { describe, expect, it } from "vitest";
import { declaredEntriesFor, isResolverConfig, parseGitHubUrl, parseManifest } from "./repoIngestion.js";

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

describe("pyproject.toml", () => {
  it("reads PEP 621 and Poetry dependencies", () => {
    const pep621 = parseManifest("pyproject.toml", '[project]\nname = "click"\ndependencies = [\n  "colorama; platform_system == \'Windows\'",\n  "Jinja2>=3",\n]\n');
    expect(pep621).toMatchObject({ ecosystem: "python", dependencies: ["colorama", "jinja2"] });

    const poetry = parseManifest("pyproject.toml", '[tool.poetry.dependencies]\npython = "^3.11"\nfastapi = "^0.110"\nuvicorn = {version = "*"}\n\n[tool.poetry.group.dev.dependencies]\npytest = "*"\n');
    expect(poetry?.dependencies).toEqual(["fastapi", "uvicorn"]);
  });
});

describe("declared entry points", () => {
  it("reads them from package.json, pyproject scripts, Cargo bins and go.mod", () => {
    expect(declaredEntriesFor("package.json", JSON.stringify({ exports: { types: "./dist/source/index.d.ts", default: "./dist/source/index.js" }, bin: { got: "./cli.js" } }))).toEqual([
      "dist/source/index.d.ts",
      "dist/source/index.js",
      "cli.js"
    ]);
    expect(declaredEntriesFor("pyproject.toml", '[project]\nname = "Flask"\n\n[project.scripts]\nflask = "flask.cli:main"\n\n[build-system]\nrequires = []\n')).toEqual(["flask/cli"]);
    expect(declaredEntriesFor("Cargo.toml", '[[bin]]\nname = "rg"\npath = "crates/core/main.rs"\n')).toEqual(["crates/core/main.rs", "src/main.rs", "src/lib.rs"]);
    expect(declaredEntriesFor("go.mod", "module github.com/go-chi/chi/v5\n\ngo 1.22\n")).toEqual(["chi.go"]);
    expect(declaredEntriesFor("packages/zod/package.json", JSON.stringify({ exports: { ".": { "@zod/source": "./src/index.ts" } } }))).toEqual(["packages/zod/src/index.ts"]);
  });
});

describe("resolver configs", () => {
  it("keeps tsconfig files and shared config packages, not other JSON", () => {
    expect(isResolverConfig("tsconfig.json")).toBe(true);
    expect(isResolverConfig("apps/web/tsconfig.build.json")).toBe(true);
    expect(isResolverConfig("apps/web/jsconfig.json")).toBe(true);
    expect(isResolverConfig("packages/tsconfig/nextjs.json")).toBe(true);
    expect(isResolverConfig("packages/typescript-config/base.json")).toBe(true);
    expect(isResolverConfig("tooling/typescript/base.json")).toBe(true);
    expect(isResolverConfig("packages/tsconfig/package.json")).toBe(false);
    expect(isResolverConfig("src/data/fixtures.json")).toBe(false);
    expect(isResolverConfig("node_modules/x/tsconfig.json")).toBe(false);
  });
});
