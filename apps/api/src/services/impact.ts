import type { ImpactEdge, ImpactReport, NormalizedRepoModel } from "@repo-doctor/shared";
import type { DeterministicAnalysis } from "./analyzer.js";
import { buildFileSignals, riskForSignal, testSubjectName, type FileSignal } from "./risk.js";

/**
 * Dependency graph for impact analysis.
 *
 * When the index carries a parsed import graph (sources were downloaded), edges are real
 * imports. Older or oversized indexes fall back to the original heuristics: basename
 * coupling plus co-change history.
 */

export interface DependencyGraph {
  /** Map from file path → set of files it depends on */
  edges: Map<string, Set<string>>;
  /** Map from file path → set of files that depend on it */
  reverseEdges: Map<string, Set<string>>;
  /** Map from file pair key → co-change count */
  coChangeMap: Map<string, number>;
  /** Where the edges came from */
  source: "imports" | "heuristic";
}

export function buildDependencyGraph(model: NormalizedRepoModel): DependencyGraph {
  const sourcePaths = model.files.filter((f) => isSourceFile(f.path)).map((f) => f.path);
  const sourceSet = new Set(sourcePaths);

  const edges = new Map<string, Set<string>>();
  const reverseEdges = new Map<string, Set<string>>();
  for (const path of sourcePaths) {
    edges.set(path, new Set());
    reverseEdges.set(path, new Set());
  }

  const addEdge = (from: string, to: string) => {
    if (!edges.has(from)) edges.set(from, new Set());
    if (!reverseEdges.has(to)) reverseEdges.set(to, new Set());
    edges.get(from)!.add(to);
    reverseEdges.get(to)!.add(from);
  };

  const source: DependencyGraph["source"] = model.importGraph ? "imports" : "heuristic";

  if (model.importGraph) {
    for (const [from, targets] of Object.entries(model.importGraph)) {
      for (const to of targets) addEdge(from, to);
    }
  } else {
    // Heuristic: file A's basename appearing in file B's path suggests coupling.
    // Bucket paths by every lowercase path token so each lookup is not a full scan.
    const byToken = new Map<string, string[]>();
    for (const path of sourcePaths) {
      if (isTestFile(path)) continue;
      for (const token of new Set(path.toLowerCase().split(/[/._-]+/))) {
        if (!byToken.has(token)) byToken.set(token, []);
        byToken.get(token)!.push(path);
      }
    }
    for (const from of sourcePaths) {
      const fromBase = baseName(from);
      if (!fromBase || fromBase.length < 3) continue;
      for (const to of byToken.get(fromBase) ?? []) {
        if (to !== from) addEdge(from, to);
      }
    }
  }

  // Co-change analysis
  const coChangeMap = new Map<string, number>();
  for (const commit of model.recentCommits) {
    const changed = commit.filesChanged.filter((f) => sourceSet.has(f));
    for (let i = 0; i < changed.length; i++) {
      for (let j = i + 1; j < changed.length; j++) {
        const key = pairKey(changed[i], changed[j]);
        coChangeMap.set(key, (coChangeMap.get(key) ?? 0) + 1);
      }
    }
  }

  return { edges, reverseEdges, coChangeMap, source };
}

export function analyzeImpact(
  targetFile: string,
  model: NormalizedRepoModel,
  analysis: Pick<DeterministicAnalysis, "fragileModules">,
  graph: DependencyGraph,
  fileSignals: FileSignal[] = buildFileSignals(model)
): ImpactReport {
  const directDependents: ImpactEdge[] = [];

  // 1. Files that import this file (reverse edges)
  const importedBy = graph.reverseEdges.get(targetFile) ?? new Set();
  for (const dep of importedBy) {
    directDependents.push({
      path: dep,
      relationship: "imported-by",
      strength: 80
    });
  }

  // 2. Files this file imports (forward edges)
  const imports = graph.edges.get(targetFile) ?? new Set();
  for (const dep of imports) {
    if (!importedBy.has(dep)) {
      directDependents.push({
        path: dep,
        relationship: "imports",
        strength: 60
      });
    }
  }

  // 3. Co-changed files
  const allPaths = [...graph.edges.keys()];
  for (const [key, count] of graph.coChangeMap) {
    const [a, b] = key.split("::");
    const other = a === targetFile ? b : b === targetFile ? a : null;
    if (!other) continue;
    if (!importedBy.has(other) && !imports.has(other)) {
      directDependents.push({
        path: other,
        relationship: "co-changed",
        strength: Math.min(100, count * 25)
      });
    }
  }

  // 4. Same-domain files (same directory)
  const targetDir = targetFile.substring(0, targetFile.lastIndexOf("/"));
  if (targetDir) {
    for (const other of allPaths) {
      if (other === targetFile) continue;
      if (other.startsWith(targetDir + "/") && !directDependents.some((d) => d.path === other)) {
        directDependents.push({
          path: other,
          relationship: "same-domain",
          strength: 30
        });
      }
    }
  }

  // Sort by strength
  directDependents.sort((a, b) => b.strength - a.strength);

  // Transitive: breadth-first over reverse edges. Real import graphs are trustworthy
  // enough to follow the whole chain; heuristic ones stop after one extra hop.
  const maxDepth = graph.source === "imports" ? Infinity : 2;
  const transitiveSet = new Set<string>();
  const seen = new Set<string>([targetFile, ...importedBy]);
  let frontier = [...importedBy];
  for (let depth = 2; depth <= maxDepth && frontier.length > 0; depth++) {
    const next: string[] = [];
    for (const file of frontier) {
      for (const caller of graph.reverseEdges.get(file) ?? []) {
        if (seen.has(caller)) continue;
        seen.add(caller);
        transitiveSet.add(caller);
        next.push(caller);
      }
    }
    frontier = next;
  }
  const transitiveFiles = [...transitiveSet].sort().slice(0, 10);

  // Impact radius counts every affected file, not just the ones listed
  const impactRadius = directDependents.length + transitiveSet.size;

  // Breakage risk: combine the target file's own fragility with how many things depend on it
  const fragileModule = analysis.fragileModules.find((m) => m.path === targetFile);
  const targetSignal = fileSignals.find((s) => s.path === targetFile);
  const selfRisk = fragileModule?.risk ?? (targetSignal ? riskForSignal(targetSignal) : 30);
  const couplingPenalty = Math.min(40, importedBy.size * 8);
  const breakageRisk = Math.min(100, selfRisk + couplingPenalty);

  // Nearby tests
  const testFiles = model.files
    .filter((f) => isTestFile(f.path))
    .map((f) => f.path);
  const targetBase = baseName(targetFile);
  const nearbyTests = testFiles
    .filter((t) => testSubjectName(t) === targetBase || (graph.edges.get(t)?.has(targetFile) ?? false))
    .slice(0, 5);

  // Likely updates: files most likely to need changes when this file changes
  const likelyUpdates = directDependents
    .filter((d) => d.relationship === "imported-by" || d.relationship === "co-changed")
    .map((d) => d.path)
    .slice(0, 5);

  // Explanation
  const explanation = buildImpactExplanation(targetFile, directDependents, transitiveFiles, breakageRisk, nearbyTests);

  return {
    targetFile,
    directDependents: directDependents.slice(0, 12),
    transitiveFiles,
    impactRadius,
    breakageRisk,
    nearbyTests,
    likelyUpdates,
    explanation
  };
}

function buildImpactExplanation(
  targetFile: string,
  directDependents: ImpactEdge[],
  transitiveFiles: string[],
  breakageRisk: number,
  nearbyTests: string[]
): string {
  const importedByCount = directDependents.filter((d) => d.relationship === "imported-by").length;
  const coChangedCount = directDependents.filter((d) => d.relationship === "co-changed").length;
  const fileName = targetFile.split("/").pop() ?? targetFile;

  const parts: string[] = [];

  if (importedByCount > 0) {
    parts.push(`**${fileName}** is directly used by ${importedByCount} other file${importedByCount > 1 ? "s" : ""}.`);
  } else {
    parts.push(`**${fileName}** has no detected direct dependents, so changes here are relatively isolated.`);
  }

  if (coChangedCount > 0) {
    parts.push(`It has been changed alongside ${coChangedCount} other file${coChangedCount > 1 ? "s" : ""} in recent commits, suggesting implicit coupling.`);
  }

  if (transitiveFiles.length > 0) {
    parts.push(`Changes could transitively affect ${transitiveFiles.length} additional file${transitiveFiles.length > 1 ? "s" : ""}.`);
  }

  if (breakageRisk >= 70) {
    parts.push(`The breakage risk is **high** (${breakageRisk}/100). Proceed with caution and ensure test coverage.`);
  } else if (breakageRisk >= 40) {
    parts.push(`The breakage risk is **moderate** (${breakageRisk}/100). Review dependents before merging.`);
  } else {
    parts.push(`The breakage risk is **low** (${breakageRisk}/100). This file is relatively safe to modify.`);
  }

  if (nearbyTests.length > 0) {
    parts.push(`${nearbyTests.length} test file${nearbyTests.length > 1 ? "s" : ""} exist nearby and should be verified.`);
  } else {
    parts.push(`No nearby test files were found. Consider adding tests before making changes.`);
  }

  return parts.join(" ");
}

// --- Utilities ---

function baseName(path: string): string {
  const name = path.split("/").pop()?.replace(/\.[^.]+$/, "").toLowerCase();
  return name ?? "";
}

function isSourceFile(path: string): boolean {
  return /\.(ts|tsx|js|jsx|mjs|cjs|py|java|kt|go|rs|rb|php|cs)$/.test(path) && !/(^|\/)(node_modules|dist|build|coverage|vendor|target)\//.test(path);
}

function isTestFile(path: string): boolean {
  return /(\.(test|spec)\.|_test\.(go|py)$|(^|\/)test_[^/]+\.py$|__tests__|(^|\/)tests?\/)/i.test(path);
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}
