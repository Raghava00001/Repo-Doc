import { describe, expect, it } from "vitest";
import type { NormalizedRepoModel } from "@repo-doctor/shared";
import { analyzeRepository, detectStack, resolveDeclaredEntry } from "./analyzer.js";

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
    { path: "src/server.ts", size: 6000, extension: "ts" },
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


describe("stack and entry points on real-world layouts", () => {
  const base = (files: string[], manifests: NormalizedRepoModel["manifests"] = []): NormalizedRepoModel => ({
    ...model,
    files: files.map((path) => ({ path, size: 100, extension: path.split(".").pop() ?? "" })),
    manifests,
    recentCommits: []
  });

  it("ignores frameworks that are only dev dependencies (ky uses Express in tests)", () => {
    const stack = detectStack(base(["source/index.ts"], [{ path: "package.json", ecosystem: "npm", dependencies: [], devDependencies: ["express", "typescript"] }]));
    expect(stack.frameworks).not.toContain("Express");
  });

  it("ignores incidental languages (ripgrep's one Homebrew .rb file)", () => {
    const rust = Array.from({ length: 40 }, (_, i) => `crates/x/src/m${i}.rs`);
    expect(detectStack(base([...rust, "pkg/brew/ripgrep-bin.rb"])).languages).toEqual(["Rust"]);
  });

  it("does not read databases out of incidental path substrings (ripgrep, upgrade, .jpg)", () => {
    const stack = detectStack(base(["crates/ripgrep/main.rs", "docs/upgrade-guides.md", "examples/example01.jpg"]));
    expect(stack.databases).toEqual([]);
    expect(detectStack(base(["prisma/schema.prisma", "src/redis.ts"])).databases).toEqual(expect.arrayContaining(["Prisma ORM", "Redis"]));
  });

  it("finds entry points in source/, Python packages and crates outside src/", () => {
    const { entryPoints } = analyzeRepository(
      base(["source/index.ts", "src/click/__init__.py", "crates/core/main.rs", "tests/index.ts", "examples/demo/main.rs"])
    );
    expect(entryPoints).toEqual(expect.arrayContaining(["source/index.ts", "src/click/__init__.py", "crates/core/main.rs"]));
    expect(entryPoints).not.toContain("tests/index.ts");
    expect(entryPoints).not.toContain("examples/demo/main.rs");
  });
});

describe("declared entry points resolve to source files", () => {
  const files = new Set(["source/index.ts", "src/flask/cli.py", "fastapi/cli.py", "crates/core/main.rs", "types/index.d.ts"]);
  it.each([
    ["dist/source/index.js", "source/index.ts"],
    ["distribution/index.d.ts", null],
    ["flask/cli", "src/flask/cli.py"],
    ["fastapi/cli", "fastapi/cli.py"],
    ["crates/core/main.rs", "crates/core/main.rs"]
  ])("%s -> %s", (stem, expected) => {
    expect(resolveDeclaredEntry(stem, files)).toBe(expected);
  });

  it("ranks declared entries above path conventions and skips examples", () => {
    const { entryPoints } = analyzeRepository({
      ...model,
      files: ["main.go", "chi.go", "_examples/hello/main.go", "docs_src/app/main.py"].map((path) => ({ path, size: 10, extension: path.split(".").pop()! })),
      manifests: [{ path: "go.mod", ecosystem: "go", dependencies: [], devDependencies: [], declaredEntries: ["chi.go"] }]
    });
    expect(entryPoints).toEqual(["chi.go", "main.go"]);
  });
});

describe("reading order", () => {
  const order = (files: string[], manifests: string[] = []) =>
    analyzeRepository({
      ...model,
      files: files.map((path) => ({ path, size: 100, extension: "" })),
      manifests: manifests.map((path) => ({ path, ecosystem: "npm", dependencies: [], devDependencies: [] })),
      recentCommits: []
    }).readingOrder;

  it("starts at the root README and still reaches code in a monorepo", () => {
    const packages = Array.from({ length: 10 }, (_, i) => `packages/p${i}`);
    const manifests = [...packages.map((dir) => `${dir}/package.json`), "package.json"];
    const paths = order([".github/README.md", ...packages.map((dir) => `${dir}/README.md`), ...manifests, "README.md", "src/index.ts"], manifests).map((step) => step.path);
    expect(paths.slice(0, 3)).toEqual(["README.md", "package.json", "src/index.ts"]);
    expect(paths).toHaveLength(8);
  });

  it("recognises README.rst and explains each file by what it is", () => {
    const steps = order(["README.rst", "Cargo.toml", "app/main.py", "src/services/domain.ts"], ["Cargo.toml"]);
    expect(steps.map((step) => step.path)).toEqual(["README.rst", "Cargo.toml", "app/main.py", "src/services/domain.ts"]);
    expect(steps[1].why).toMatch(/manifest/i);
    expect(steps[2].why).toMatch(/Entry points/);
    expect(steps[3].why).not.toMatch(/Entry points/); // "domain" contains "main"
  });
});
