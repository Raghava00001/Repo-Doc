import type { DebtBand, FragileModule, NormalizedRepoModel } from "@repo-doctor/shared";

export interface FileSignal {
  path: string;
  churn: number;
  /** Fan-in: how many files depend on this one (parsed imports, or a path heuristic). */
  imports: number;
  size: number;
  hasTests: boolean;
}

export function detectFragileModules(model: NormalizedRepoModel): FragileModule[] {
  const files = buildFileSignals(model);
  return files
    .map((file) => {
      const risk = riskForSignal(file);
      const reasons = [
        file.churn > 5 ? "high recent churn" : null,
        file.imports > 8 ? "many dependency edges" : null,
        file.size > 20_000 ? "large file size" : null,
        !file.hasTests ? "no nearby tests detected" : null
      ].filter(Boolean) as string[];

      return {
        path: file.path,
        risk,
        reasons,
        recommendedAction: risk > 70 ? "Split responsibilities and add characterization tests." : "Add ownership notes and targeted tests."
      };
    })
    .filter((module) => module.risk >= 30)
    .sort((a, b) => b.risk - a.risk)
    .slice(0, 8);
}

export function scoreTechnicalDebt(modules: FragileModule[]) {
  const average = modules.length ? modules.reduce((sum, module) => sum + module.risk, 0) / modules.length : 20;
  const score = Math.min(100, Math.round(average));
  return { score, band: bandForScore(score) };
}

/**
 * Risk is driven by churn and fan-in; size and missing tests add to it.
 * File size is in bytes: every 200 B adds a point, capped at 25 so big generated files
 * do not dominate the ranking.
 */
export function riskForSignal(file: FileSignal): number {
  return Math.min(100, file.churn * 7 + Math.min(file.imports, 15) * 4 + Math.min(25, Math.floor(file.size / 200)) + (file.hasTests ? 0 : 18));
}

export function buildFileSignals(model: NormalizedRepoModel): FileSignal[] {
  const changedFiles = new Map<string, number>();
  for (const commit of model.recentCommits) {
    for (const path of commit.filesChanged) {
      changedFiles.set(path, (changedFiles.get(path) ?? 0) + 1);
    }
  }

  const testedNames = new Set<string>();
  for (const file of model.files) {
    if (isTestPath(file.path)) testedNames.add(testSubjectName(file.path));
  }

  // With a parsed graph, any file a test imports counts as covered, whatever the test is named.
  const testedPaths = new Set<string>();
  for (const [from, targets] of Object.entries(model.importGraph ?? {})) {
    if (isTestPath(from)) for (const target of targets) testedPaths.add(target);
  }

  const fanIn = model.importGraph ? countFanIn(model.importGraph) : heuristicFanIn(model);

  return model.files
    .filter((file) => isSourceFile(file.path) && !isTestPath(file.path))
    .map((file) => ({
      path: file.path,
      churn: changedFiles.get(file.path) ?? 0,
      imports: fanIn.get(file.path) ?? 0,
      size: file.size,
      hasTests: testedPaths.has(file.path) || testedNames.has(baseNameOf(file.path))
    }));
}

function countFanIn(graph: Record<string, string[]>) {
  const counts = new Map<string, number>();
  for (const [from, targets] of Object.entries(graph)) {
    // Tests importing a module make it safer, not riskier: they don't count toward fan-in.
    if (isTestPath(from)) continue;
    for (const target of targets) counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  return counts;
}

/** Pre-v1.1 heuristic: how many other paths mention this file's basename as a path token. */
function heuristicFanIn(model: NormalizedRepoModel) {
  const tokenCounts = new Map<string, number>();
  for (const file of model.files) {
    for (const token of new Set(file.path.toLowerCase().split(/[/._-]+/))) {
      tokenCounts.set(token, (tokenCounts.get(token) ?? 0) + 1);
    }
  }
  const counts = new Map<string, number>();
  for (const file of model.files) {
    counts.set(file.path, Math.max(0, (tokenCounts.get(baseNameOf(file.path)) ?? 1) - 1));
  }
  return counts;
}

/**
 * The source name a test file covers: "foo.test.ts", "foo_test.go", "test_foo.py" and
 * "FooTest.java" all map to "foo".
 */
export function testSubjectName(path: string): string {
  return baseNameOf(path)
    .replace(/\.(test|spec)$/, "")
    .replace(/_test$/, "")
    .replace(/^test_/, "")
    .replace(/(tests?|spec)$/, "");
}

function baseNameOf(path: string): string {
  return (path.split("/").pop() ?? path).replace(/\.[^.]+$/, "").toLowerCase();
}

function isTestPath(path: string): boolean {
  return /(\.(test|spec)\.|_test\.(go|py)$|(^|\/)test_[^/]+\.py$|Tests?\.(java|kt|cs)$|__tests__|(^|\/)tests?\/)/i.test(path);
}

function isSourceFile(path: string) {
  return /\.(ts|tsx|js|jsx|mjs|cjs|py|java|kt|go|rs|rb|php|cs)$/.test(path) && !/(^|\/)(node_modules|dist|build|coverage|vendor|target)\//.test(path);
}

function bandForScore(score: number): DebtBand {
  if (score >= 80) return "critical";
  if (score >= 60) return "risky";
  if (score >= 35) return "watch";
  return "healthy";
}
