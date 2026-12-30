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
      // An HttpError with a status: anything else reaches the user as a 500.
      for (const url of ["https://gitlab.com/acme/payments", "https://github.com/acme", "nonsense", "https://github.com/a b/c"]) {
        expect(() => parseGitHubUrl(url)).toThrow(expect.objectContaining({ status: 400 }));
      }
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

describe("dependency lists with brackets, extras and pins", () => {
  const deps = (path: string, content: string) => parseManifest(path, content)?.dependencies;

  it("reads Cargo dependencies after a feature list, and dependency tables", () => {
    const toml = [
      "[package]", 'name = "x"', "[dependencies]", 'serde = { version = "1", features = ["derive"] }', "tokio = { features = [", '  "full",', "] }",
      "axum.workspace = true", "# old = 1", 'actix-web = "4"', "", "[dependencies.sqlx]", 'version = "0.7"', "", "[dev-dependencies]", 'criterion = "0.5"'
    ].join("\n");
    expect(deps("Cargo.toml", toml)).toEqual(["serde", "tokio", "axum", "actix-web", "sqlx"]);
  });

  it("reads pyproject dependencies that use extras and comments", () => {
    const toml = '[project]\ndependencies = [\n  "uvicorn[standard]>=0.1",  # don\'t pin [yet]\n  "FastAPI",\n]\n';
    expect(deps("pyproject.toml", toml)).toEqual(["uvicorn", "fastapi"]);
  });

  it("normalises requirements.txt names and skips options", () => {
    expect(deps("requirements.txt", "Django==4.2\r\nuvicorn[standard]==0.2\nflask!=1.0\n-r base.txt\n# note\n\nredis ; python_version > '3'\n")).toEqual(["django", "uvicorn", "flask", "redis"]);
  });

  it("reads single-line go.mod requires and drops major-version suffixes", () => {
    const mod = "module github.com/a/b\n\ngo 1.22\n\nrequire github.com/gin-gonic/gin v1.9.0\n\nrequire (\n\tgithub.com/gofiber/fiber/v2 v2.5.0\n)\n";
    expect(deps("go.mod", mod)).toEqual(["github.com/gin-gonic/gin", "github.com/gofiber/fiber"]);
  });
});
