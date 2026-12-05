# How Repo Doctor calculates what it shows

Every number in the dashboard comes from a deterministic calculation described here. The
dashboard shows the inputs of each score under **How this score is calculated**, so any
value can be checked by hand. Measured accuracy is in [BENCHMARK.md](BENCHMARK.md).

## 1. Import graph

Repo Doctor downloads the repository once as a tarball and reads each source file's imports.
It does not run or compile the code.

| Language | What is read | How a specifier becomes a file |
|---|---|---|
| TypeScript / JavaScript | `import`/`export … from`, side-effect `import`, `import()`, `require()` | Relative paths with `.js → .ts` mapping and `index` files; `tsconfig`/`jsconfig` `paths` and `baseUrl` from the nearest `tsconfig.json`, inherited through `extends` (relative paths, arrays and workspace config packages such as `@acme/tsconfig/base.json`; comments and trailing commas allowed); monorepo workspace packages by name, through `exports` conditions and `dist/ → src/` mapping; the `@/` convention; `.d.ts` only as a last resort |
| Python | `import a.b`, `from x import y` (including relative imports) | Module files and packages; `from pkg import sub` links to `sub` when it is a module; `src/` and other plain directories as roots, but never a match inside another package (`from types import X` is the standard library) |
| Go | `import` blocks | Module path from `go.mod` → package directory → every file of that package |
| Rust | `mod`, `use` trees (grouped, aliased, `self`, `super::super`), `extern crate` | Module files from the crate root (`lib.rs`/`main.rs`); other crates in the workspace by their `Cargo.toml` name |
| Java / Kotlin | `import` | Fully qualified class name → file |

Imports quoted in strings, docstrings, template literals and comment lines are ignored.
Third-party packages are left out: the graph only has edges between files in the repository.

**Known limits**

- Imports built at runtime (`importlib.import_module(name)`, `require(variable)`) are not seen.
- An import statement written inside an ordinary JavaScript string (code generation) is read as an import.
- `extends` pointing to a published package (`@tsconfig/node20`) is not followed, because it is not in the
  repository; such packages rarely set `paths`. A shared config is read when it is named `tsconfig*.json` or sits
  in a config folder (`tsconfig/`, `typescript-config/`, `typescript/`).
- Go links whole packages, not files, and ignores build constraints.
- Rust `#[path]` attributes, `cfg` conditions and macros that expand to modules are not handled.
- Very large repositories (over about 100 MB) skip the source download, and the graph falls back to
  guessing from file names. The impact panel then shows a warning.

## 2. Entry points

Best evidence first:

1. **Declared by a manifest:** `package.json` `exports`/`main`/`module`/`bin`; `pyproject.toml`
   console scripts (`flask = "flask.cli:main"` → `flask/cli.py`); `Cargo.toml` `[[bin]]` paths
   and `src/main.rs`/`src/lib.rs`; the Go module's root file (`cobra.go` for
   `github.com/spf13/cobra`). Built paths are mapped back to source (`dist/source/index.js` →
   `source/index.ts`).
2. **Conventions:** `src/index.ts`, `__main__.py`, `cmd/*/main.go`, `app/layout.tsx` (Next.js), and so on.

Files under `tests/`, `examples/`, `_examples/`, `docs/`, `docs_src/`, `benches/`, `testdata/`
and test files are never entry points.

## 3. Fragility (fragile modules, technical debt)

Each non-test source file gets a score from 0 to 100, the sum of three capped terms (capped at 100):

| Term | Points | Cap |
|---|---|---|
| Recent churn | 7 per recent commit that changed the file (30 commits with a token, 8 without) | 35 |
| Fan-in | 4 per **non-test** file that imports it | 60 |
| Size | 1 per 200 bytes | 25 |

Files scoring 30 or more are listed as fragile (top 8). The **technical debt score** is the
average score of the listed files; its band is healthy (< 35), watch (< 60), risky (< 80) or
critical.

Whether a test covers the file is detected and shown (in the impact panel), but not scored.

**How the weights were checked** ([RISK_VALIDATION.md](RISK_VALIDATION.md)). The weights were
set by hand. Each benchmark repository was then scored as it was a year before its pinned
commit and compared with the files bug-fix commits touched in the following year. Across the
8 repositories with enough fixes to judge, the score's AUC is 0.84 (0.5 is a coin flip; it
was above 0.5 in 7 and exactly 0.5 in one), and 69% of its top 8 files got a bug fix, against
34% of all files.

- **A "no tests" term was dropped.** The score used to add 18 points for a file no test covers.
  In all 8 repositories that term ranked files the wrong way (AUC 0.37 on its own): files with
  a test got *more* bug fixes, likely because well-maintained libraries test their busiest code.
  Dropping it raised the AUC from 0.75 to 0.84.
- **Size carries most of the signal.** File size alone reaches 0.85, about the same as the
  score. Fan-in adds little on average (0.86 without it) but was kept: removing terms until
  these 8 repositories score best would fit the weights to them, not validate them.

Read a score as a ranking aid, not a probability.

## 4. Impact of changing a file

- **Direct dependents:** non-test files that import it. Test files that import it are listed as
  *tested by* and are not counted.
- **Transitive dependents:** non-test files that reach it through a chain of imports (the whole
  chain with a parsed graph, one extra hop for a name-based guess).
- **Impact radius** = direct + transitive dependents. Files in the same folder and files changed
  in the same commits are listed for context only; they are not counted.
- **Nearby tests:** test files that import it, or are named after it.
- **Breakage risk** = the file's own churn and size terms (as above) + **8 per direct
  dependent (cap 40)** + **2 per transitive dependent (cap 20)**, capped at 100. Fan-in is left
  out of the file's own terms here, because direct dependents already count it.

## 5. Architecture flow

With a parsed graph, the data flow is a real import path from the first entry point: each step
is a file the previous step imports, choosing a new folder first and then files many others
depend on. Each step shows the import it rests on (*Verified: a.ts imports b.ts*). Without a
graph, steps are guessed from folder names (routes → services → models) and are labelled
*Unverified*.

## 6. AI explanation

AI is optional and only rephrases the findings above. It receives the computed results with
instructions to use only those facts. Its answer is then checked: if it mentions a file that
is not in the repository, or an "N/100" score the analysis did not compute, it is discarded and
a template summary is shown instead.

## 7. Benchmark

`npm run bench -w apps/api` runs 17 pinned public repositories through this pipeline and
compares the import graph with independent tools: the TypeScript compiler, Python's `ast`
module and `go list`. See [BENCHMARK.md](BENCHMARK.md) for the results and for every remaining
disagreement, each with its explanation.

`npm run bench:risk -w apps/api` checks the fragility score against a year of real bug-fix
history in the same repositories; see [RISK_VALIDATION.md](RISK_VALIDATION.md).
