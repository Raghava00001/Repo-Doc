import { describe, expect, it } from "vitest";
import { buildImportGraph, expandRustUse, extractImportSpecifiers, joinPath, parseCargoToml } from "./importGraph.js";

function graphOf(sources: Record<string, string>, extraPaths: string[] = [], goMods: Record<string, string> = {}) {
  const map = new Map(Object.entries(sources));
  return buildImportGraph(map, [...Object.keys(sources), ...extraPaths], { goMods: new Map(Object.entries(goMods)) });
}

describe("extractImportSpecifiers", () => {
  it("finds every JS/TS import form and ignores commented-out imports", () => {
    const specs = extractImportSpecifiers(
      "src/a.ts",
      `
      import x from "./x";
      import type { Y } from './y';
      import * as z from "./z";
      import "./side-effect";
      export { w } from "./w";
      const lazy = await import("./lazy");
      const req = require("./req");
      // import nope from "./commented";
      /* import nope2 from "./block"; */
      const url = "https://example.com"; import after from "./after";
      `
    );
    expect(specs.sort()).toEqual(["./after", "./lazy", "./req", "./side-effect", "./w", "./x", "./y", "./z"].sort());
  });

  it("parses multi-line python imports", () => {
    const specs = extractImportSpecifiers("app/main.py", "from .models import (\n  User,\n)\nimport os, app.db\n");
    expect(specs).toContain(".models");
    expect(specs).toContain("app.db");
    expect(specs).toContain("os");
  });
});

describe("buildImportGraph", () => {
  it("resolves TS relative imports, .js-suffixed ESM imports, index files and @/ aliases", () => {
    const graph = graphOf(
      {
        "web/src/main.tsx": `import { App } from "./App"; import { api } from "@/lib/api"; import React from "react";`,
        "web/src/App.tsx": `import { Button } from "./components";`,
        "api/src/server.ts": `import { db } from "./db.js"; import { env } from "../config/env.js";`
      },
      ["web/package.json", "web/src/lib/api.ts", "web/src/components/index.ts", "api/src/db.ts", "api/config/env.ts"]
    );

    expect(graph["web/src/main.tsx"]).toEqual(["web/src/App.tsx", "web/src/lib/api.ts"]);
    expect(graph["web/src/App.tsx"]).toEqual(["web/src/components/index.ts"]);
    expect(graph["api/src/server.ts"]).toEqual(["api/config/env.ts", "api/src/db.ts"]);
  });

  it("resolves python relative, absolute and source-root imports", () => {
    const graph = graphOf(
      {
        "src/app/main.py": "from .routes import users\nfrom app.db import session\nimport requests\n",
        "src/app/routes/users.py": "from ..services.billing import charge\n"
      },
      ["src/app/__init__.py", "src/app/routes/__init__.py", "src/app/db.py", "src/app/services/billing.py"]
    );

    expect(graph["src/app/main.py"]).toEqual(["src/app/db.py", "src/app/routes/__init__.py", "src/app/routes/users.py"]);
    expect(graph["src/app/routes/users.py"]).toEqual(["src/app/services/billing.py"]);
  });

  it("resolves go imports through go.mod module paths", () => {
    const graph = graphOf(
      {
        "cmd/server/main.go": `package main\nimport (\n  "fmt"\n  "github.com/acme/ledger/internal/store"\n)\n`
      },
      ["internal/store/store.go", "internal/store/store_test.go", "go.mod"],
      { "go.mod": "module github.com/acme/ledger\n\ngo 1.22\n" }
    );

    expect(graph["cmd/server/main.go"]).toEqual(["internal/store/store.go"]);
  });

  it("resolves rust mod declarations and crate paths", () => {
    const graph = graphOf(
      {
        "src/main.rs": "mod handlers;\nuse crate::db::pool::Pool;\n",
        "src/handlers.rs": "use super::db::Conn;\nmod auth;\n"
      },
      ["src/db/mod.rs", "src/db/pool.rs", "src/handlers/auth.rs"]
    );

    expect(graph["src/main.rs"]).toEqual(["src/db/pool.rs", "src/handlers.rs"]);
    expect(graph["src/handlers.rs"]).toEqual(["src/db/mod.rs", "src/handlers/auth.rs"]);
  });

  it("resolves java imports by package path", () => {
    const graph = graphOf(
      { "src/main/java/com/acme/App.java": "import com.acme.billing.Invoice;\nimport java.util.List;\n" },
      ["src/main/java/com/acme/billing/Invoice.java"]
    );

    expect(graph["src/main/java/com/acme/App.java"]).toEqual(["src/main/java/com/acme/billing/Invoice.java"]);
  });
});

describe("tsconfig paths and workspace packages", () => {
  it("resolves tsconfig paths (with comments and trailing commas) and baseUrl imports", () => {
    const sources = new Map([
      ["web/src/pages/home.tsx", `import { Button } from "@ui/Button"; import { cfg } from "config/app"; import { x } from "lodash";`]
    ]);
    const tsconfig = `{
      // editor settings
      "compilerOptions": {
        "baseUrl": "./src",
        "paths": { "@ui/*": ["components/ui/*"], },
      },
    }`;
    const graph = buildImportGraph(sources, ["web/src/pages/home.tsx", "web/src/components/ui/Button.tsx", "web/src/config/app.ts", "web/tsconfig.json"], {
      tsConfigs: new Map([["web/tsconfig.json", tsconfig]])
    });
    expect(graph["web/src/pages/home.tsx"]).toEqual(["web/src/components/ui/Button.tsx", "web/src/config/app.ts"]);
  });

  it("follows extends: inherited paths resolve against the config that defines them", () => {
    const sources = new Map([["apps/web/src/page.ts", `import { db } from "@shared/db"; import { log } from "#lib/log";`]]);
    const graph = buildImportGraph(sources, ["apps/web/src/page.ts", "libs/db/index.ts", "apps/web/src/lib/log.ts"], {
      tsConfigs: new Map([
        ["tsconfig.base.json", `{ "compilerOptions": { "paths": { "@shared/*": ["libs/*"] } } }`],
        // The child adds no paths of its own; "#lib/*" comes from a second parent in the array form.
        ["apps/web/tsconfig.json", `{ "extends": ["../../tsconfig.base", "./tsconfig.lib.json"], "compilerOptions": { "strict": true } }`],
        ["apps/web/tsconfig.lib.json", `{ "compilerOptions": { "paths": { "#lib/*": ["./src/lib/*"] } } }`]
      ])
    });
    // Two parents both set paths: the later one wins, as in TypeScript, so "@shared/*" is gone.
    expect(graph["apps/web/src/page.ts"]).toEqual(["apps/web/src/lib/log.ts"]);
  });

  it("follows extends into a workspace config package, with paths relative to the child's baseUrl", () => {
    const sources = new Map([["apps/web/src/page.ts", `import { Button } from "@/components/Button";`]]);
    const graph = buildImportGraph(sources, ["apps/web/src/page.ts", "apps/web/src/components/Button.tsx", "packages/tsconfig/nextjs.json"], {
      packageJsons: new Map([["packages/tsconfig/package.json", JSON.stringify({ name: "@acme/tsconfig" })]]),
      tsConfigs: new Map([
        ["packages/tsconfig/nextjs.json", `{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }`],
        ["apps/web/tsconfig.json", `{ "extends": "@acme/tsconfig/nextjs.json", "compilerOptions": { "baseUrl": "." } }`]
      ])
    });
    expect(graph["apps/web/src/page.ts"]).toEqual(["apps/web/src/components/Button.tsx"]);
  });

  it("lets the nearest tsconfig.json apply even without paths, and survives extends cycles", () => {
    const sources = new Map([
      ["tools/gen.ts", `import { x } from "~lib/x";`],
      ["src/app.ts", `import { x } from "~lib/x";`]
    ]);
    const graph = buildImportGraph(sources, ["tools/gen.ts", "src/app.ts", "src/lib/x.ts"], {
      tsConfigs: new Map([
        ["tsconfig.json", `{ "compilerOptions": { "paths": { "~lib/*": ["src/lib/*"] } } }`],
        ["tools/tsconfig.json", `{ "extends": "./tsconfig.a.json", "compilerOptions": { "module": "nodenext" } }`],
        ["tools/tsconfig.a.json", `{ "extends": "./tsconfig.json" }`]
      ])
    });
    expect(graph["src/app.ts"]).toEqual(["src/lib/x.ts"]);
    expect(graph["tools/gen.ts"]).toEqual([]);
  });

  it("resolves monorepo workspace packages by name, including built entry points and subpaths", () => {
    const sources = new Map([
      ["apps/web/src/app.ts", `import { Card } from "@acme/ui"; import { fmt } from "@acme/ui/format"; import { db } from "server-utils";`],
      ["tests/basic.test.ts", `import { create } from "zustand";`]
    ]);
    const graph = buildImportGraph(
      sources,
      ["apps/web/src/app.ts", "packages/ui/src/index.ts", "packages/ui/src/format.ts", "packages/server/lib.ts", "src/index.ts", "tests/basic.test.ts"],
      {
        packageJsons: new Map([
          ["packages/ui/package.json", JSON.stringify({ name: "@acme/ui", main: "./dist/index.js" })],
          ["packages/server/package.json", JSON.stringify({ name: "server-utils", main: "lib.js" })],
          ["package.json", JSON.stringify({ name: "zustand", main: "./index.js" })]
        ])
      }
    );
    expect(graph["apps/web/src/app.ts"]).toEqual(["packages/server/lib.ts", "packages/ui/src/format.ts", "packages/ui/src/index.ts"]);
    expect(graph["tests/basic.test.ts"]).toEqual(["src/index.ts"]);
  });
});

describe("rust workspaces (ripgrep-style)", () => {
  it("expands grouped use trees, aliases, self and globs", () => {
    expect(expandRustUse("crate::flags::{self, GenerateMode, sub::{A as B, C}, x::*}").sort()).toEqual(
      ["crate::flags", "crate::flags::GenerateMode", "crate::flags::sub::A", "crate::flags::sub::C", "crate::flags::x"].sort()
    );
  });

  it("reads crate names and custom lib paths from Cargo.toml", () => {
    expect(parseCargoToml('[package]\nname = "grep-searcher" # comment\n\n[lib]\npath = "src/lib.rs"\n')).toEqual({ name: "grep-searcher", libPath: "src/lib.rs" });
    expect(parseCargoToml("[workspace]\nmembers = []\n")).toBeNull();
  });

  it("resolves grouped crate:: imports from a crate rooted outside src/, cross-crate uses, and super::super", () => {
    const sources = new Map([
      ["crates/core/main.rs", "mod flags;\nuse crate::flags::{GenerateMode, SpecialMode};\nuse grep_searcher::{Searcher, sink::Sink};\nuse std::io;\nuse serde::Deserialize;\n"],
      ["crates/core/flags/mod.rs", "mod defs;\n"],
      ["crates/core/flags/defs/deep.rs", "use super::super::lowargs::Low;\n"]
    ]);
    const graph = buildImportGraph(
      sources,
      [...sources.keys(), "crates/core/flags/defs.rs", "crates/core/flags/lowargs.rs", "crates/searcher/src/lib.rs", "crates/searcher/src/sink.rs"],
      { cargoTomls: new Map([["crates/searcher/Cargo.toml", '[package]\nname = "grep-searcher"\n']]) }
    );

    expect(graph["crates/core/main.rs"]).toEqual(["crates/core/flags/mod.rs", "crates/searcher/src/lib.rs", "crates/searcher/src/sink.rs"]);
    expect(graph["crates/core/flags/defs/deep.rs"]).toEqual(["crates/core/flags/lowargs.rs"]);
  });
});

describe("joinPath", () => {
  it("normalizes . and .. segments", () => {
    expect(joinPath("a/b", "../c/./d")).toBe("a/c/d");
    expect(joinPath("", "./x")).toBe("x");
  });
});

describe("python resolution found by the benchmark (pallets/click)", () => {
  it("does not mistake a standard-library import for a module inside a package", () => {
    const sources = new Map([["src/click/_compat.py", "from types import TracebackType\nfrom .types import ParamType\n"]]);
    const graph = buildImportGraph(sources, [...sources.keys(), "src/click/__init__.py", "src/click/types.py"]);
    expect(graph["src/click/_compat.py"]).toEqual(["src/click/types.py"]); // only the relative import
  });

  it("still resolves packages under a plain source directory", () => {
    const sources = new Map([["examples/complex/complex/commands/cmd_init.py", "from complex.cli import pass_environment\n"]]);
    const graph = buildImportGraph(sources, [...sources.keys(), "examples/complex/complex/__init__.py", "examples/complex/complex/cli.py"]);
    expect(graph["examples/complex/complex/commands/cmd_init.py"]).toEqual(["examples/complex/complex/cli.py"]);
  });

  it("ignores import statements quoted inside strings", () => {
    const sources = new Map([["tests/test_imports.py", 'IMPORT_TEST = b"""\nimport click\n"""\nimport json\n']]);
    const graph = buildImportGraph(sources, [...sources.keys(), "click.py"]);
    expect(graph["tests/test_imports.py"]).toEqual([]);
  });
});

describe("javascript resolution found by the benchmark", () => {
  it("resolves require('..') and require('../../') to the directory's index (expressjs/express)", () => {
    const sources = new Map([
      ["examples/auth/index.js", "var express = require('../../');\n"],
      ["lib/router/route.js", "const utils = require('..');\n"]
    ]);
    const graph = buildImportGraph(sources, [...sources.keys(), "index.js", "lib/index.js"]);
    expect(graph["examples/auth/index.js"]).toEqual(["index.js"]);
    expect(graph["lib/router/route.js"]).toEqual(["lib/index.js"]);
  });

  it("maps a package's own name through conditional exports to its source (sindresorhus/got)", () => {
    const sources = new Map([["documentation/examples/runkit-example.js", "import got from 'got';\n"]]);
    const graph = buildImportGraph(sources, [...sources.keys(), "source/index.ts"], {
      packageJsons: new Map([["package.json", JSON.stringify({ name: "got", exports: { types: "./dist/source/index.d.ts", default: "./dist/source/index.js" } })]])
    });
    expect(graph["documentation/examples/runkit-example.js"]).toEqual(["source/index.ts"]);
  });

  it("falls back to declaration files for type-only modules (shadcn-ui/taxonomy)", () => {
    const sources = new Map([["components/nav.tsx", 'import { MainNavItem } from "types"\n']]);
    const graph = buildImportGraph(sources, [...sources.keys(), "types/index.d.ts"], {
      tsConfigs: new Map([["tsconfig.json", '{ "compilerOptions": { "baseUrl": "." } }']])
    });
    expect(graph["components/nav.tsx"]).toEqual(["types/index.d.ts"]);
  });

  it("ignores imports inside template literals and comment lines (colinhacks/zod)", () => {
    const sources = new Map([
      ["packages/tsc/generate.ts", 'const cfg = { imports: [`import * as z from "./zod";`] };\n/**\n * import { x } from "./doc";\n */\n// import "./old";\nimport { real } from "./real";\n']
    ]);
    const graph = buildImportGraph(sources, [...sources.keys(), "packages/tsc/zod.ts", "packages/tsc/doc.ts", "packages/tsc/old.ts", "packages/tsc/real.ts"]);
    expect(graph["packages/tsc/generate.ts"]).toEqual(["packages/tsc/real.ts"]);
  });
});

describe("imports that used to be missed", () => {
  it("reads names from a Python import that spans lines", () => {
    const paths = ["pkg/__init__.py", "pkg/m.py", "pkg/n.py", "pkg/a.py", "pkg/b.py"];
    const graph = buildImportGraph(
      new Map([
        ["pkg/m.py", "from . import (\n    a,  # first (of two)\n    b as c,\n)\nx = (1)\n"],
        ["pkg/n.py", "from . import a, \\\n    b\n"]
      ]),
      paths
    );
    expect(graph["pkg/m.py"]).toEqual(["pkg/__init__.py", "pkg/a.py", "pkg/b.py"]);
    expect(graph["pkg/n.py"]).toEqual(["pkg/__init__.py", "pkg/a.py", "pkg/b.py"]);
  });

  it("is not confused by a glob string that looks like a comment", () => {
    const source = "const g = \"src/*\";\nconst t = `${g}/*`;\nconst a = require('./a');\n/* require('./no') */\nimport('./b'); // import('./no2')\nconst u = 'https://x.y'; require('./c');\n";
    expect(extractImportSpecifiers("x.js", source).sort()).toEqual(["./a", "./b", "./c"]);
  });
});
