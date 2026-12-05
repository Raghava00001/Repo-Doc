import type { DebtBand, FragileModule, NormalizedRepoModel, ScoreFactor } from "@repo-doctor/shared";

export interface FileSignal {
  path: string;
  churn: number;
  /** Fan-in: how many files depend on this one (parsed imports, or a path heuristic). */
  imports: number;
  size: number;
  hasTests: boolean;
  /** The test file that covers this one, when one was found. */
  coveredBy?: string;
  /** How many recent commits churn was counted over. */
  commitWindow?: number;
}

export function detectFragileModules(model: NormalizedRepoModel): FragileModule[] {
  const files = buildFileSignals(model);
  return files
    .map((file) => {
      const breakdown = riskFactors(file);
      const risk = totalOf(breakdown);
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
        breakdown,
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
 * Fragility of one file, as the sum of four capped terms (then capped at 100):
 *
 * | term          | points                                     | cap |
 * |---------------|--------------------------------------------|-----|
 * | recent churn  | 7 per recent commit that touched the file  | 35  |
 * | fan-in        | 4 per non-test file that imports it        | 60  |
 * | size          | 1 per 200 bytes                            | 25  |
 * | no tests      | 18 when no test imports or names the file  | 18  |
 *
 * The weights are a documented starting point, not a validated model: they rank files
 * that change often, are widely depended on, are large and are untested above the rest.
 * See docs/METHODOLOGY.md.
 */
export const RISK_WEIGHTS = {
  churnPerCommit: 7,
  churnCap: 35,
  fanInPerDependent: 4,
  fanInCap: 60,
  bytesPerPoint: 200,
  sizeCap: 25,
  untested: 18
} as const;

export function riskFactors(file: FileSignal): ScoreFactor[] {
  const w = RISK_WEIGHTS;
  const window = file.commitWindow ? ` of the last ${file.commitWindow} commits` : "";
  return [
    {
      label: "Recent churn",
      evidence: file.churn === 0 ? `not changed in${window || " recent commits"}` : `changed in ${file.churn}${window || " recent commits"}`,
      points: Math.min(w.churnCap, file.churn * w.churnPerCommit),
      maxPoints: w.churnCap
    },
    {
      label: "Fan-in",
      evidence: `${file.imports} non-test file${file.imports === 1 ? "" : "s"} depend${file.imports === 1 ? "s" : ""} on it`,
      points: Math.min(w.fanInCap, file.imports * w.fanInPerDependent),
      maxPoints: w.fanInCap
    },
    {
      label: "Size",
      evidence: `${(file.size / 1024).toFixed(1)} KB`,
      points: Math.min(w.sizeCap, Math.floor(file.size / w.bytesPerPoint)),
      maxPoints: w.sizeCap
    },
    {
      label: "Test coverage",
      evidence: file.hasTests ? `covered by ${file.coveredBy ?? "a matching test file"}` : "no test imports or is named after this file",
      points: file.hasTests ? 0 : w.untested,
      maxPoints: w.untested
    }
  ];
}

export function totalOf(factors: ScoreFactor[]): number {
  return Math.min(100, factors.reduce((sum, factor) => sum + factor.points, 0));
}

export function riskForSignal(file: FileSignal): number {
  return totalOf(riskFactors(file));
}

export function buildFileSignals(model: NormalizedRepoModel): FileSignal[] {
  const changedFiles = new Map<string, number>();
  for (const commit of model.recentCommits) {
    for (const path of commit.filesChanged) {
      changedFiles.set(path, (changedFiles.get(path) ?? 0) + 1);
    }
  }

  const testedNames = new Map<string, string>();
  for (const file of model.files) {
    if (isTestPath(file.path) && !testedNames.has(testSubjectName(file.path))) testedNames.set(testSubjectName(file.path), file.path);
  }

  // With a parsed graph, any file a test imports counts as covered, whatever the test is named.
  const testedPaths = new Map<string, string>();
  for (const [from, targets] of Object.entries(model.importGraph ?? {})) {
    if (isTestPath(from)) for (const target of targets) if (!testedPaths.has(target)) testedPaths.set(target, from);
  }

  const fanIn = model.importGraph ? countFanIn(model.importGraph) : heuristicFanIn(model);

  return model.files
    .filter((file) => isSourceFile(file.path) && !isTestPath(file.path))
    .map((file) => {
      const coveredBy = testedPaths.get(file.path) ?? testedNames.get(baseNameOf(file.path));
      return {
        path: file.path,
        churn: changedFiles.get(file.path) ?? 0,
        imports: fanIn.get(file.path) ?? 0,
        size: file.size,
        hasTests: coveredBy !== undefined,
        coveredBy,
        commitWindow: model.recentCommits.length
      };
    });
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

export function isTestPath(path: string): boolean {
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
