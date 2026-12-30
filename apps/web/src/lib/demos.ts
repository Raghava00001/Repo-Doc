import type { DebtBand, DependencyManifest, FragileModule, ImpactEdge, ImpactReport, RepoAnalysis, RepoFile, ScoreFactor } from "@repo-doctor/shared";
import { paymentsSample, pythonSample, rustSample, type DemoSample } from "./mock";
import { isSourceFile, isTestPath } from "./paths";

export interface DemoRepo {
  label: string;
  title: string;
  url: string;
  analysis: RepoAnalysis;
  files: RepoFile[];
  manifests: DependencyManifest[];
  importGraph: Record<string, string[]>;
}

/*
 * The samples are invented repositories with no API index behind them. Everything numeric is
 * calculated here from each sample's files, imports and churn with the API's own formulas
 * (docs/METHODOLOGY.md), so scores, counts, the dependency tree and the impact panel agree
 * with each other, as they do for a real repository.
 */

const COMMIT_WINDOW = 30;

function importersOf(sample: DemoSample, path: string) {
  return Object.keys(sample.importGraph).filter((from) => sample.importGraph[from].includes(path));
}

function ownFactors(sample: DemoSample, path: string): { churn: ScoreFactor; size: ScoreFactor } {
  const commits = sample.churn[path] ?? 0;
  const size = sample.files.find((file) => file.path === path)?.size ?? 0;
  return {
    churn: {
      label: "Recent churn",
      evidence: commits ? `changed in ${commits} of the last ${COMMIT_WINDOW} commits` : `not changed in the last ${COMMIT_WINDOW} commits`,
      points: Math.min(35, commits * 7),
      maxPoints: 35
    },
    size: { label: "Size", evidence: `${(size / 1024).toFixed(1)} KB`, points: Math.min(25, Math.floor(size / 200)), maxPoints: 25 }
  };
}

function totalOf(factors: ScoreFactor[]) {
  return Math.min(100, factors.reduce((sum, factor) => sum + factor.points, 0));
}

function fragileModulesOf(sample: DemoSample): FragileModule[] {
  return sample.files
    .filter((file) => isSourceFile(file.path) && !isTestPath(file.path))
    .map((file) => {
      const { churn, size } = ownFactors(sample, file.path);
      const dependents = importersOf(sample, file.path).filter((path) => !isTestPath(path)).length;
      const breakdown: ScoreFactor[] = [
        churn,
        { label: "Fan-in", evidence: `${dependents} non-test file${plural(dependents)} depend${dependents === 1 ? "s" : ""} on it`, points: Math.min(60, dependents * 4), maxPoints: 60 },
        size
      ];
      return {
        path: file.path,
        risk: totalOf(breakdown),
        reasons: (sample.churn[file.path] ?? 0) > 5 ? ["high recent churn"] : [],
        breakdown,
        recommendedAction: sample.recommendedActions[file.path] ?? "Add ownership notes and targeted tests."
      };
    })
    .filter((module) => module.risk >= 30)
    .sort((a, b) => b.risk - a.risk)
    .slice(0, 8);
}

function bandForScore(score: number): DebtBand {
  if (score >= 80) return "critical";
  if (score >= 60) return "risky";
  return score >= 35 ? "watch" : "healthy";
}

function buildDemo(label: string, title: string, url: string, sample: DemoSample): DemoRepo {
  const { analysis, files, manifests, importGraph } = sample;
  const fragileModules = fragileModulesOf(sample);
  const debtScore = Math.round(fragileModules.reduce((sum, module) => sum + module.risk, 0) / fragileModules.length);
  const debtBand = bandForScore(debtScore);
  const { domains } = analysis.architecture;
  const top = fragileModules[0];

  return {
    label,
    title,
    url,
    files,
    manifests,
    importGraph,
    analysis: {
      ...analysis,
      fragileModules,
      debtScore,
      debtBand,
      architecture: {
        ...analysis.architecture,
        summary:
          `${sample.name} is a ${[...analysis.stack.languages, ...analysis.stack.frameworks].join(", ")} project. ` +
          `The codebase is organized into ${domains.length} domain areas: ${domains.map((domain) => domain.name).join(", ")}. ` +
          `It has ${files.length} indexed files, ${analysis.entryPoints.length} entry points, and a technical debt score of ${debtScore}/100 (${debtBand}).`,
        riskNarrative: `The highest risk is concentrated in **${fileNameOf(top.path)}** (${top.risk}/100). ${analysis.architecture.riskNarrative}`
      }
    }
  };
}

const SAMPLES: [string, string, string, DemoSample][] = [
  ["Payments Platform (TS)", "Payments Platform (TypeScript)", "https://github.com/acme/payments-platform", paymentsSample],
  ["Actix Ledger (Rust)", "Actix Ledger (Rust)", "https://github.com/ledger-org/actix-ledger", rustSample],
  ["FastAPI ML (Python)", "FastAPI ML Inference (Python)", "https://github.com/ml-labs/fastapi-ml-inference", pythonSample]
];

export const DEMO_REPOS: DemoRepo[] = SAMPLES.map((entry) => buildDemo(...entry));

/** The sample a GitHub URL refers to, ignoring case, a trailing slash and ".git". */
export function findDemoByUrl(url: string): DemoRepo | undefined {
  const normalize = (value: string) => value.trim().toLowerCase().replace(/\/+$/, "").replace(/\.git$/, "");
  return DEMO_REPOS.find((demo) => normalize(demo.url) === normalize(url));
}

export function isDemoAnalysis(analysisId: string) {
  return DEMO_REPOS.some((demo) => demo.analysis.id === analysisId);
}

/** The impact report for a file of a sample repository, following its import graph as the API does. */
export function buildDemoImpact(filePath: string, analysisId: string): ImpactReport {
  const sample = SAMPLES.map(([, , , candidate]) => candidate).find((candidate) => candidate.analysis.id === analysisId) ?? paymentsSample;
  const importers = importersOf(sample, filePath);
  const direct = importers.filter((path) => !isTestPath(path));
  const imports = sample.importGraph[filePath] ?? [];
  const coChanged = sample.coChanged.filter((pair) => pair.includes(filePath)).map((pair) => pair.find((path) => path !== filePath)!);

  const edges: ImpactEdge[] = [];
  const addEdges = (paths: string[], relationship: ImpactEdge["relationship"], strength: number) => {
    for (const path of paths) if (path !== filePath && !edges.some((edge) => edge.path === path)) edges.push({ path, relationship, strength });
  };
  addEdges(direct, "imported-by", 80);
  addEdges(imports, "imports", 60);
  addEdges(importers.filter(isTestPath), "tested-by", 50);
  const folder = filePath.slice(0, filePath.lastIndexOf("/") + 1);
  const siblings = folder ? sample.files.map((file) => file.path).filter((path) => isSourceFile(path) && path.startsWith(folder) && !path.slice(folder.length).includes("/")) : [];
  addEdges(coChanged, "co-changed", 25);
  addEdges(siblings, "same-domain", 30);
  edges.sort((a, b) => b.strength - a.strength);

  const reached = new Set([filePath, ...direct]);
  const transitive: string[] = [];
  for (const path of reached) {
    for (const caller of importersOf(sample, path)) {
      if (reached.has(caller) || isTestPath(caller)) continue;
      reached.add(caller); // a Set iterates over entries added while looping
      transitive.push(caller);
    }
  }
  transitive.sort();

  const own = ownFactors(sample, filePath);
  const riskBreakdown: ScoreFactor[] = [
    // Only source files are scored; a README or a manifest has no fragility of its own.
    ...(isSourceFile(filePath) && !isTestPath(filePath) ? [own.churn, own.size] : []),
    { label: "Direct dependents", evidence: `${direct.length} non-test file${plural(direct.length)} import${direct.length === 1 ? "s" : ""} it`, points: Math.min(40, direct.length * 8), maxPoints: 40 },
    {
      label: "Transitive dependents",
      evidence: `${transitive.length} more file${transitive.length === 1 ? " reaches" : "s reach"} it through a chain of imports`,
      points: Math.min(20, transitive.length * 2),
      maxPoints: 20
    }
  ];
  const risk = totalOf(riskBreakdown);
  const band = risk >= 70 ? "high" : risk >= 40 ? "moderate" : "low";
  const nearbyTests = importers.filter(isTestPath);
  const shownCoChanged = edges.filter((edge) => edge.relationship === "co-changed").length;

  const sentences = [
    direct.length ? `**${fileNameOf(filePath)}** is directly imported by ${direct.length} non-test file${plural(direct.length)}.` : `**${fileNameOf(filePath)}** has no detected direct dependents.`,
    shownCoChanged ? `It has been changed alongside ${shownCoChanged} other file${plural(shownCoChanged)} in recent commits, suggesting implicit coupling.` : "",
    transitive.length ? `Changes could transitively affect ${transitive.length} more file${plural(transitive.length)}.` : "",
    `The breakage risk is **${band}** (${risk}/100).`,
    isSourceFile(filePath) && !isTestPath(filePath) && nearbyTests.length === 0 ? "No test covers it yet: consider adding one before changing it." : ""
  ];

  return {
    targetFile: filePath,
    directDependents: edges.slice(0, 12),
    transitiveFiles: transitive.slice(0, 10),
    impactRadius: direct.length + transitive.length,
    breakageRisk: risk,
    nearbyTests,
    likelyUpdates: edges.filter((edge) => edge.relationship === "imported-by" || edge.relationship === "co-changed").map((edge) => edge.path).slice(0, 5),
    riskBreakdown,
    graphSource: "imports",
    explanation: sentences.filter(Boolean).join(" ")
  };
}

function fileNameOf(path: string) {
  return path.split("/").pop() ?? path;
}

function plural(count: number) {
  return count === 1 ? "" : "s";
}
