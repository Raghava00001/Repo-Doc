/**
 * Repo Doctor accuracy benchmark.
 *
 *   npm run bench -w apps/api              # every repository in bench/repos.json
 *   npm run bench -w apps/api -- ky click  # a subset
 *
 * Each repository is pinned to a commit, downloaded once as a tarball (cached in
 * bench/.cache) and run through the production pipeline: the tarball reader, the
 * source-file selection, the import-graph builder and the analyzer. Only the GitHub API
 * calls are skipped, so there is no commit history and churn is zero.
 *
 * The graph is then compared with a reference graph built by independent tools (see
 * bench/oracles): the TypeScript compiler, Python's ast module, and `go list`.
 * Results go to bench/results/*.json and docs/BENCHMARK.md.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NormalizedRepoModel, RepoFile } from "@repo-doctor/shared";
import { analyzeRepository } from "../src/services/analyzer.js";
import { buildGraphFromSources, extensionFor, isDependencyManifest, MAX_FILES, parseManifest, selectSourcePaths } from "../src/services/repoIngestion.js";
import { isTestPath } from "../src/services/risk.js";
import { extractTarGz } from "../src/services/tarball.js";
import { goReference } from "./oracles/go.js";
import { typescriptReference } from "./oracles/typescript.js";

interface BenchRepo {
  name: string;
  repo: string;
  sha: string;
  language: string;
  reference: "typescript" | "python" | "go" | null;
  expectedEntryPoints: string[];
  entryPointSource?: string;
  /** Hand-checked explanation of any remaining disagreement with the reference. */
  mismatchNote?: string;
}

type Graph = Map<string, Set<string>>;

const here = dirname(fileURLToPath(import.meta.url));
const cacheDir = join(here, ".cache");
const resultsDir = join(here, "results");
const JS_TS = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

async function main() {
  const repos: BenchRepo[] = JSON.parse(readFileSync(join(here, "repos.json"), "utf8"));
  const only = process.argv.slice(2);
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(resultsDir, { recursive: true });

  const results = [];
  for (const repo of repos.filter((r) => only.length === 0 || only.includes(r.name))) {
    process.stdout.write(`${repo.name} ... `);
    const result = await benchmark(repo);
    writeFileSync(join(resultsDir, `${repo.name}.json`), JSON.stringify(result, null, 2));
    console.log(result.edges ? `P=${pct(result.edges.precision)} R=${pct(result.edges.recall)}` : "no reference", `${result.timing.graphMs} ms`);
    results.push(result);
  }
  if (only.length === 0) writeFileSync(join(here, "..", "..", "..", "docs", "BENCHMARK.md"), renderReport(results));
}

async function benchmark(repo: BenchRepo) {
  const archive = await download(repo);
  const t0 = performance.now();
  const entries = extractTarGz(archive, { stripFirstSegment: true, include: () => true });
  const extractMs = performance.now() - t0;
  const root = materialize(repo, entries);

  const allFiles: RepoFile[] = entries.map((entry) => ({ path: entry.path, size: entry.content.length, extension: extensionFor(entry.path) }));
  const files = allFiles.slice(0, MAX_FILES);
  const wanted = selectSourcePaths(files);
  const sources = new Map(entries.filter((entry) => wanted.has(entry.path)).map((entry) => [entry.path, entry.content.toString("utf8")]));

  const t1 = performance.now();
  const importGraph = buildGraphFromSources(sources, files);
  const graphMs = performance.now() - t1;

  const manifests = files
    .filter((file) => isDependencyManifest(file.path))
    .slice(0, 40)
    .map((file) => parseManifest(file.path, sources.get(file.path) ?? ""))
    .filter((manifest): manifest is NonNullable<typeof manifest> => manifest !== null);
  const model: NormalizedRepoModel = {
    metadata: { owner: repo.repo.split("/")[0], name: repo.name, fullName: repo.repo, url: `https://github.com/${repo.repo}`, defaultBranch: "main", description: null, stars: 0, forks: 0, lastCommitSha: repo.sha },
    files,
    manifests,
    recentCommits: [],
    importGraph,
    truncated: allFiles.length > MAX_FILES
  };
  const t2 = performance.now();
  const analysis = analyzeRepository(model);
  const analysisMs = performance.now() - t2;

  const tool = toGraph(importGraph);
  const parsed = [...sources.keys()].filter((path) => importGraph[path] !== undefined);
  const linked = new Set<string>();
  for (const [from, targets] of tool) if (targets.size) [from, ...targets].forEach((path) => linked.add(path));

  const comparison = compare(repo, root, tool, parsed, new Set(files.map((file) => file.path)), sources);
  const detected = analysis.entryPoints;

  return {
    name: repo.name,
    repo: repo.repo,
    sha: repo.sha,
    language: repo.language,
    reference: repo.reference,
    mismatchNote: repo.mismatchNote ?? null,
    files: files.length,
    sourceFilesParsed: parsed.length,
    filesLinked: linked.size,
    toolEdges: [...tool.values()].reduce((n, targets) => n + targets.size, 0),
    stack: analysis.stack,
    entryPoints: {
      expected: repo.expectedEntryPoints,
      source: repo.entryPointSource ?? null,
      detected: detected.slice(0, 8),
      found: repo.expectedEntryPoints.filter((path) => detected.includes(path)),
      missed: repo.expectedEntryPoints.filter((path) => !detected.includes(path))
    },
    timing: { extractMs: Math.round(extractMs), graphMs: Math.round(graphMs), analysisMs: Math.round(analysisMs) },
    ...comparison
  };
}

function compare(repo: BenchRepo, root: string, tool: Graph, parsed: string[], allPaths: Set<string>, sources: Map<string, string>) {
  if (!repo.reference) return { edges: null, impact: null };

  let reference: Graph;
  let candidate = tool;
  let level: "file" | "package" = "file";
  let isJudged: (from: string, to: string) => boolean = () => true;
  let notes: string[] = [];

  if (repo.reference === "typescript") {
    const files = parsed.filter((path) => JS_TS.test(path));
    const { edges, unjudged } = typescriptReference(root, files, allPaths);
    // A hand-written index.js with an index.d.ts beside it is one module: the compiler
    // resolves to the declaration file, Repo Doctor to the code that runs. Compare them as one.
    const canonical = (path: string) => {
      if (!path.endsWith(".d.ts")) return path;
      const stem = path.slice(0, -".d.ts".length);
      return [".js", ".mjs", ".cjs"].map((ext) => stem + ext).find((js) => allPaths.has(js)) ?? path;
    };
    reference = canonicalize(edges, canonical);
    candidate = canonicalize(restrict(tool, (from, to) => JS_TS.test(from) && JS_TS.test(to)), canonical);
    const unjudgedByFile = new Map<string, Set<string>>();
    for (const [file, specs] of unjudged) {
      const key = canonical(file);
      unjudgedByFile.set(key, new Set([...(unjudgedByFile.get(key) ?? []), ...specs]));
    }
    const workspaces = workspacePackages(sources);
    // A tool edge into a workspace package the compiler could not resolve (no node_modules) is not judged.
    isJudged = (from, to) =>
      !(unjudgedByFile.get(from) && [...unjudgedByFile.get(from)!].some((spec) => workspaces.some((ws) => (spec === ws.name || spec.startsWith(`${ws.name}/`)) && to.startsWith(ws.dir ? `${ws.dir}/` : ""))));
    const unjudgedCount = [...unjudged.values()].reduce((n, specs) => n + specs.size, 0);
    notes = [`${unjudgedCount} bare import specifiers the compiler could not resolve without node_modules (external packages or workspace packages); tool edges into workspace packages from those files are not judged.`];
  } else if (repo.reference === "python") {
    const files = parsed.filter((path) => path.endsWith(".py"));
    const output = execFileSync("python", ["-I", join(here, "oracles", "python_imports.py")], {
      input: JSON.stringify({ root, files, allPaths: [...allPaths] }),
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024
    });
    const parsedOutput: { edges: Record<string, string[]>; syntaxErrors: string[] } = JSON.parse(output);
    reference = toGraph(parsedOutput.edges);
    candidate = restrict(tool, (from, to) => from.endsWith(".py") && to.endsWith(".py") && !parsedOutput.syntaxErrors.includes(from));
    if (parsedOutput.syntaxErrors.length) notes = [`${parsedOutput.syntaxErrors.length} files skipped: not valid Python 3 syntax.`];
  } else {
    try {
      reference = goReference(root);
    } catch {
      return { edges: null, impact: null, notes: ["`go list` failed (it needs network access to load module dependencies); not compared."] };
    }
    // `go list ./...` skips directories named testdata or starting with _ or . by design,
    // so packages there are outside the comparison on both sides.
    const known = new Set(reference.keys());
    candidate = restrict(collapseToDirectories(restrict(tool, (from, to) => from.endsWith(".go") && to.endsWith(".go"))), (from, to) => known.has(from) && known.has(to));
    level = "package";
    notes = ["Compared at package level, over the packages `go list ./...` loads (it skips testdata/, _* and .* directories)."];
  }

  // Edges the reference cannot judge are left out of the impact comparison too, so impact
  // sets are compared over the same graph as the edge scores.
  const judgedOnly = restrict(candidate, (from, to) => from === to || reference.get(from)?.has(to) === true || isJudged(from, to));
  return { edges: { level, ...edgeAgreement(candidate, reference, isJudged) }, impact: impactAgreement(judgedOnly, reference, level), notes };
}

function edgeAgreement(tool: Graph, reference: Graph, isJudged: (from: string, to: string) => boolean) {
  let truePositives = 0;
  let judged = 0;
  let unjudged = 0;
  const falsePositives: string[] = [];
  const falseNegatives: string[] = [];
  for (const [from, targets] of tool) {
    for (const to of targets) {
      if (reference.get(from)?.has(to)) {
        truePositives++;
        judged++;
      } else if (isJudged(from, to)) {
        judged++;
        falsePositives.push(`${from} -> ${to}`);
      } else unjudged++;
    }
  }
  let referenceEdges = 0;
  for (const [from, targets] of reference) {
    for (const to of targets) {
      referenceEdges++;
      if (!tool.get(from)?.has(to)) falseNegatives.push(`${from} -> ${to}`);
    }
  }
  const precision = judged ? truePositives / judged : 1;
  const recall = referenceEdges ? truePositives / referenceEdges : 1;
  return {
    referenceEdges,
    toolEdgesJudged: judged,
    toolEdgesUnjudged: unjudged,
    truePositives,
    precision,
    recall,
    f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    falsePositives: falsePositives.slice(0, 25),
    falseNegatives: falseNegatives.slice(0, 25)
  };
}

/**
 * For every node that the reference graph says has dependents, compare the set of
 * dependents (direct and transitive, tests excluded) that each graph reports, which is
 * what the impact panel's radius counts. Macro-averaged over those nodes.
 */
function impactAgreement(tool: Graph, reference: Graph, level: "file" | "package") {
  const skip = (node: string) => level === "file" && isTestPath(node);
  const toolReverse = reverse(tool);
  const referenceReverse = reverse(reference);
  let precisionSum = 0;
  let recallSum = 0;
  let exact = 0;
  let targets = 0;
  for (const node of referenceReverse.keys()) {
    if (skip(node)) continue;
    const expected = dependents(referenceReverse, node, skip);
    if (expected.size === 0) continue;
    const predicted = dependents(toolReverse, node, skip);
    const hits = [...predicted].filter((path) => expected.has(path)).length;
    precisionSum += predicted.size ? hits / predicted.size : 1;
    recallSum += hits / expected.size;
    if (hits === expected.size && predicted.size === expected.size) exact++;
    targets++;
  }
  return { targets, precision: targets ? precisionSum / targets : 1, recall: targets ? recallSum / targets : 1, exactMatch: targets ? exact / targets : 1 };
}

function dependents(reverseGraph: Graph, start: string, skip: (node: string) => boolean) {
  const seen = new Set<string>();
  let frontier = [start];
  while (frontier.length) {
    const next: string[] = [];
    for (const node of frontier) {
      for (const caller of reverseGraph.get(node) ?? []) {
        if (caller === start || seen.has(caller) || skip(caller)) continue;
        seen.add(caller);
        next.push(caller);
      }
    }
    frontier = next;
  }
  return seen;
}

// --- helpers ---

async function download(repo: BenchRepo): Promise<Buffer> {
  const file = join(cacheDir, `${repo.name}-${repo.sha.slice(0, 12)}.tgz`);
  if (!existsSync(file)) {
    const response = await fetch(`https://codeload.github.com/${repo.repo}/tar.gz/${repo.sha}`);
    if (!response.ok) throw new Error(`${repo.repo}: download failed (${response.status})`);
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  }
  return readFileSync(file);
}

/** Write the checkout to disk once, for the reference tools that read files themselves. */
function materialize(repo: BenchRepo, entries: { path: string; content: Buffer }[]) {
  const root = join(cacheDir, `${repo.name}-${repo.sha.slice(0, 12)}`);
  const marker = join(root, ".bench-complete");
  if (existsSync(marker)) return root;
  for (const entry of entries) {
    const target = join(root, entry.path);
    try {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, entry.content);
    } catch {
      // Names Windows cannot store (e.g. with ':') are skipped; no reference tool needs them.
    }
  }
  writeFileSync(marker, "");
  return root;
}

function toGraph(record: Record<string, string[]>): Graph {
  return new Map(Object.entries(record).map(([from, targets]) => [from, new Set(targets)]));
}

function canonicalize(graph: Graph, canonical: (path: string) => string): Graph {
  const out: Graph = new Map();
  for (const [from, targets] of graph) {
    const key = canonical(from);
    if (!out.has(key)) out.set(key, new Set());
    for (const to of targets) if (canonical(to) !== key) out.get(key)!.add(canonical(to));
  }
  return out;
}

function restrict(graph: Graph, keep: (from: string, to: string) => boolean): Graph {
  const out: Graph = new Map();
  for (const [from, targets] of graph) {
    const kept = [...targets].filter((to) => keep(from, to));
    if (kept.length || keep(from, from)) out.set(from, new Set(kept));
  }
  return out;
}

function collapseToDirectories(graph: Graph): Graph {
  const out: Graph = new Map();
  const dir = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
  for (const [from, targets] of graph) {
    const fromDir = dir(from);
    if (!out.has(fromDir)) out.set(fromDir, new Set());
    for (const to of targets) if (dir(to) !== fromDir) out.get(fromDir)!.add(dir(to));
  }
  return out;
}

function reverse(graph: Graph): Graph {
  const out: Graph = new Map();
  for (const [from, targets] of graph) {
    for (const to of targets) {
      if (!out.has(to)) out.set(to, new Set());
      out.get(to)!.add(from);
    }
  }
  return out;
}

function workspacePackages(sources: Map<string, string>) {
  const packages: { name: string; dir: string }[] = [];
  for (const [path, content] of sources) {
    if (!path.endsWith("package.json")) continue;
    try {
      const name = JSON.parse(content).name;
      if (typeof name === "string") packages.push({ name, dir: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "" });
    } catch {
      // not JSON
    }
  }
  return packages;
}

/** One decimal, but never rounds an imperfect score up to "100.0%". */
function pct(value: number) {
  const one = (value * 100).toFixed(1);
  return `${value < 1 && one === "100.0" ? (Math.floor(value * 10000) / 100).toFixed(2) : one}%`;
}

function renderReport(results: Awaited<ReturnType<typeof benchmark>>[]): string {
  const compared = results.filter((r) => r.edges);
  const sum = (pick: (r: (typeof compared)[number]) => number) => compared.reduce((n, r) => n + pick(r), 0);
  const tp = sum((r) => r.edges!.truePositives);
  const judged = sum((r) => r.edges!.toolEdgesJudged);
  const referenceEdges = sum((r) => r.edges!.referenceEdges);
  const scored = results.filter((r) => r.entryPoints.expected.length > 0);
  const entryHits = scored.filter((r) => r.entryPoints.missed.length === 0).length;
  const firstHits = scored.filter((r) => r.entryPoints.expected.includes(r.entryPoints.detected[0])).length;
  const referenceName = { typescript: "TypeScript compiler", python: "Python `ast`", go: "`go list`" } as const;

  const lines = [
    "# Accuracy benchmark",
    "",
    "<!-- Generated by `npm run bench -w apps/api`. Do not edit by hand. -->",
    "",
    `Repo Doctor was run on ${results.length} public repositories, each pinned to a commit, through the same code the API uses`,
    "(tarball reader, file selection, import-graph builder, analyzer). Its import graph was compared with one built by",
    "independent tools that share no code with it:",
    "",
    "- **TypeScript / JavaScript:** the TypeScript compiler's parser and module resolver (`ts.resolveModuleName`), configured from each file's nearest tsconfig/jsconfig.",
    "- **Python:** Python's own parser (`ast`) plus the interpreter's import rules (package roots, `src/` layouts, relative imports, script directories).",
    "- **Go:** `go list -json ./...`, compared package to package, because Go imports whole packages.",
    "- **Rust, Java:** no reference tool in this benchmark; only coverage and entry points are reported.",
    "",
    "## Summary",
    "",
    `- **Import edges:** ${pct(judged ? tp / judged : 1)} precision and ${pct(referenceEdges ? tp / referenceEdges : 1)} recall over ${referenceEdges.toLocaleString("en")} reference edges in ${compared.length} repositories (micro-averaged).`,
    `- **Impact sets** (every file that depends on a file, directly or transitively, tests excluded): ${pct(sum((r) => r.impact!.precision * r.impact!.targets) / Math.max(1, sum((r) => r.impact!.targets)))} precision and ${pct(sum((r) => r.impact!.recall * r.impact!.targets) / Math.max(1, sum((r) => r.impact!.targets)))} recall, weighted by the ${sum((r) => r.impact!.targets).toLocaleString("en")} files compared.`,
    `- **Entry points:** the declared entry point was detected in ${entryHits} of ${scored.length} repositories, and ranked first in ${firstHits}.`,
    `- **Speed:** building the graph took at most ${Math.max(...results.map((r) => r.timing.graphMs))} ms (largest: ${results.reduce((a, b) => (b.sourceFilesParsed > a.sourceFilesParsed ? b : a)).sourceFilesParsed.toLocaleString("en")} source files). Download time is not included.`,
    "",
    "## Results",
    "",
    "| Repository | Language | Reference | Source files | Reference edges | Precision | Recall | Impact P / R | Entry point | Graph build |",
    "|---|---|---|---:|---:|---:|---:|---:|---|---:|",
    ...results.map((r) => {
      const e = r.edges;
      const entry = r.entryPoints.expected.length === 0 ? "not scored" : r.entryPoints.missed.length ? `missed ${r.entryPoints.missed.join(", ")}` : r.entryPoints.expected.includes(r.entryPoints.detected[0]) ? "found, ranked 1st" : "found";
      return `| [${r.repo}](https://github.com/${r.repo}/tree/${r.sha}) | ${r.language} | ${r.reference ? referenceName[r.reference] : "none"} | ${r.sourceFilesParsed.toLocaleString("en")} | ${e ? `${e.referenceEdges.toLocaleString("en")}${e.level === "package" ? " (pkg)" : ""}` : "-"} | ${e ? pct(e.precision) : "-"} | ${e ? pct(e.recall) : "-"} | ${r.impact ? `${pct(r.impact.precision)} / ${pct(r.impact.recall)}` : "-"} | ${entry} | ${r.timing.graphMs} ms |`;
    }),
    "",
    "## Every remaining disagreement",
    "",
    ...results.flatMap((r) => {
      const e = r.edges;
      if (!e || (e.falsePositives.length === 0 && e.falseNegatives.length === 0)) return [];
      return [
        `### ${r.repo}`,
        "",
        ...(r.mismatchNote ? [r.mismatchNote, ""] : []),
        ...e.falsePositives.map((edge) => `- reported, not in reference: \`${edge}\``),
        ...e.falseNegatives.map((edge) => `- in reference, not reported: \`${edge}\``),
        ""
      ];
    }),
    "## How the comparison is scoped",
    "",
    "- Only files Repo Doctor parses are compared, and only edges between files in the repository (third-party packages are out of scope).",
    "- Dependencies are not installed, so the compiler cannot resolve imports of a monorepo's own workspace packages. Those edges are counted as *not judged* rather than right or wrong; the count is in `bench/results/<repo>.json`.",
    "- A hand-written `index.js` with an `index.d.ts` beside it is one module: the compiler resolves to the declaration, Repo Doctor to the code that runs.",
    "- `go list ./...` skips `testdata/`, `_*` and `.*` directories by design, so packages there are outside the Go comparison.",
    "- Expected entry points come from what each repository declares (package.json `exports`/`main`/`bin`, pyproject console scripts, Cargo `[[bin]]`, the Go module's root package); the source of each is in `bench/repos.json`.",
    "- No commit history is fetched, so churn is zero and risk scores are not part of this benchmark. Risk weights are a documented heuristic (see [METHODOLOGY.md](METHODOLOGY.md)), not a validated predictor.",
    "",
    "## Reproduce",
    "",
    "```powershell",
    "npm run bench -w apps/api",
    "```",
    "",
    "Needs Python 3 and Go on the PATH; Go downloads public module metadata on first run.",
    ""
  ];
  return lines.join("\n");
}

await main();
