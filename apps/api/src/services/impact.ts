import type { ImpactEdge, ImpactReport, NormalizedRepoModel } from "@repo-doctor/shared";
import type { DeterministicAnalysis } from "./analyzer.js";
import { buildFileSignals } from "./risk.js";

/**
 * Build a lightweight dependency graph from the repo model.
 * Since we don't have AST-level import resolution, we use heuristic signals:
 *   1. Name-based coupling: files that reference another file's basename
 *   2. Co-change coupling: files that changed together in recent commits
 *   3. Domain coupling: files in the same directory
 */

export interface DependencyGraph {
  /** Map from file path → set of files it likely depends on */
  edges: Map<string, Set<string>>;
  /** Map from file path → set of files that likely depend on it */
  reverseEdges: Map<string, Set<string>>;
  /** Map from file pair key → co-change count */
  coChangeMap: Map<string, number>;
}

export function buildDependencyGraph(model: NormalizedRepoModel): DependencyGraph {
  const sourcePaths = model.files
    .filter((f) => isSourceFile(f.path))
    .map((f) => f.path);

  const edges = new Map<string, Set<string>>();
  const reverseEdges = new Map<string, Set<string>>();

  // Initialize all source files
  for (const path of sourcePaths) {
    edges.set(path, new Set());
    reverseEdges.set(path, new Set());
  }

  // Heuristic: if file A's basename appears in file B's path segments, A likely imports B or vice versa
  for (const from of sourcePaths) {
    const fromBase = baseName(from);
    if (!fromBase || fromBase.length < 3) continue;

    for (const to of sourcePaths) {
      if (from === to) continue;
      const toBase = baseName(to);
      if (!toBase) continue;

      // If one file's basename is a substring of the other's path (excluding test files referencing source)
      if (to.toLowerCase().includes(fromBase) && !isTestFile(to)) {
        edges.get(from)?.add(to);
        reverseEdges.get(to)?.add(from);
      }
    }
  }

  // Co-change analysis
  const coChangeMap = new Map<string, number>();
  for (const commit of model.recentCommits) {
    const changed = commit.filesChanged.filter((f) => sourcePaths.includes(f));
    for (let i = 0; i < changed.length; i++) {
      for (let j = i + 1; j < changed.length; j++) {
        const key = pairKey(changed[i], changed[j]);
        coChangeMap.set(key, (coChangeMap.get(key) ?? 0) + 1);
      }
    }
  }

  return { edges, reverseEdges, coChangeMap };
}

export function analyzeImpact(
  targetFile: string,
  model: NormalizedRepoModel,
  analysis: DeterministicAnalysis,
  graph: DependencyGraph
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
  for (const other of allPaths) {
    if (other === targetFile) continue;
    const key = pairKey(targetFile, other);
    const count = graph.coChangeMap.get(key) ?? 0;
    if (count > 0 && !importedBy.has(other) && !imports.has(other)) {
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

  // Transitive: follow reverse edges one more level
  const transitiveSet = new Set<string>();
  for (const dep of importedBy) {
    const secondLevel = graph.reverseEdges.get(dep) ?? new Set();
    for (const transitive of secondLevel) {
      if (transitive !== targetFile && !importedBy.has(transitive)) {
        transitiveSet.add(transitive);
      }
    }
  }
  const transitiveFiles = [...transitiveSet].slice(0, 10);

  // Impact radius = direct + transitive count
  const impactRadius = directDependents.length + transitiveFiles.length;

  // Breakage risk: combine the target file's own fragility with how many things depend on it
  const fragileModule = analysis.fragileModules.find((m) => m.path === targetFile);
  const fileSignals = buildFileSignals(model);
  const targetSignal = fileSignals.find((s) => s.path === targetFile);
  const selfRisk = fragileModule?.risk ?? (targetSignal ? Math.min(100, targetSignal.churn * 7 + targetSignal.imports * 4 + Math.floor(targetSignal.size / 80) + (targetSignal.hasTests ? 0 : 18)) : 30);
  const couplingPenalty = Math.min(40, importedBy.size * 8);
  const breakageRisk = Math.min(100, selfRisk + couplingPenalty);

  // Nearby tests
  const testFiles = model.files
    .filter((f) => isTestFile(f.path))
    .map((f) => f.path);
  const targetBase = baseName(targetFile) ?? "";
  const nearbyTests = testFiles.filter((t) => {
    const tLower = t.toLowerCase();
    return tLower.includes(targetBase) || targetBase && tLower.includes(targetBase);
  }).slice(0, 5);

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
  return /\.(ts|tsx|js|jsx|py|java|go|rs|rb|php|cs)$/.test(path) && !/node_modules|dist|build|coverage|vendor/.test(path);
}

function isTestFile(path: string): boolean {
  return /(\.(test|spec)\.|__tests__|\/test\/|\/tests\/)/i.test(path);
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}
