import type { DependencyManifest, ImpactEdge, ImpactReport, RepoAnalysis, RepoFile, ScoreFactor } from "@repo-doctor/shared";
import {
  demoAnalysis,
  demoFiles,
  demoManifests,
  pythonAnalysis,
  pythonFiles,
  pythonManifests,
  rustAnalysis,
  rustFiles,
  rustManifests
} from "./mock";

export interface DemoRepo {
  label: string;
  title: string;
  url: string;
  analysis: RepoAnalysis;
  files: RepoFile[];
  manifests: DependencyManifest[];
}

/**
 * Sample analyses have no index behind them. Their scores are given breakdowns built with
 * the same weights the API uses (docs/METHODOLOGY.md), so the "How this score is
 * calculated" view behaves exactly as it does for a real repository.
 */
function ownFactors(points: number): ScoreFactor[] {
  const untested = points >= 18 ? 18 : 0;
  const rest = points - untested;
  // Churn moves in steps of 7; size absorbs the remainder and stays within its cap of 25.
  const commits = Math.min(5, Math.max(Math.floor((rest * 0.4) / 7), Math.ceil((rest - 25) / 7)));
  const sizePoints = Math.max(0, rest - commits * 7);
  return [
    { label: "Recent churn", evidence: commits ? `changed in ${commits} of the last 30 commits` : "not changed in the last 30 commits", points: commits * 7, maxPoints: 35 },
    { label: "Size", evidence: `${((sizePoints * 200) / 1024).toFixed(1)} KB`, points: sizePoints, maxPoints: 25 },
    { label: "Test coverage", evidence: untested ? "no test imports or is named after this file" : "covered by a matching test file", points: untested, maxPoints: 18 }
  ];
}

export function demoRiskBreakdown(risk: number): ScoreFactor[] {
  const dependents = Math.min(15, Math.floor((risk * 0.4) / 4));
  const own = ownFactors(risk - dependents * 4);
  const fanIn: ScoreFactor = { label: "Fan-in", evidence: `${dependents} non-test files depend on it`, points: dependents * 4, maxPoints: 60 };
  return [own[0], fanIn, own[1], own[2]];
}

function withBreakdowns(analysis: RepoAnalysis): RepoAnalysis {
  return {
    ...analysis,
    fragileModules: analysis.fragileModules.map((module) => {
      const breakdown = demoRiskBreakdown(module.risk);
      const points = (label: string) => breakdown.find((factor) => factor.label === label)?.points ?? 0;
      // The same reason rules as the API (risk.ts), so the card says what the numbers say.
      const reasons = [
        points("Recent churn") > 35 ? "high recent churn" : null,
        points("Fan-in") > 32 ? "many dependency edges" : null,
        points("Test coverage") > 0 ? "no nearby tests detected" : null
      ].filter((reason): reason is string => reason !== null);
      return { ...module, breakdown, reasons };
    })
  };
}

export const DEMO_REPOS: DemoRepo[] = [
  {
    label: "Payments Platform (TS)",
    title: "Payments Platform (TypeScript)",
    url: "https://github.com/acme/payments-platform",
    analysis: withBreakdowns(demoAnalysis),
    files: demoFiles,
    manifests: demoManifests
  },
  {
    label: "Actix Ledger (Rust)",
    title: "Actix Ledger (Rust)",
    url: "https://github.com/ledger-org/actix-ledger",
    analysis: withBreakdowns(rustAnalysis),
    files: rustFiles,
    manifests: rustManifests
  },
  {
    label: "FastAPI ML (Python)",
    title: "FastAPI ML Inference (Python)",
    url: "https://github.com/ml-labs/fastapi-ml-inference",
    analysis: withBreakdowns(pythonAnalysis),
    files: pythonFiles,
    manifests: pythonManifests
  }
];

export function isDemoAnalysis(analysisId: string) {
  return DEMO_REPOS.some((demo) => demo.analysis.id === analysisId);
}

/** Canned impact report for demo repositories, which have no backend index. */
export function buildDemoImpact(filePath: string, analysisId: string): ImpactReport {
  const fileName = filePath.split("/").pop() ?? filePath;
  const isRust = analysisId === rustAnalysis.id;
  const isPython = analysisId === pythonAnalysis.id;

  let nearbyTest = `${filePath.replace(/\.\w+$/, ".test.ts")}`;
  let directDeps: ImpactEdge[] = [
    { path: "apps/api/src/server.ts", relationship: "imported-by", strength: 80 },
    { path: "apps/api/src/routes/analysis.ts", relationship: "co-changed", strength: 50 }
  ];
  let transitiveFiles = ["apps/api/src/services/repoIndexer.ts"];
  let likelyUpdates = ["apps/api/src/server.ts"];

  if (isRust) {
    nearbyTest = `tests/verify_tests.rs`;
    directDeps = [
      { path: "src/main.rs", relationship: "imported-by", strength: 90 },
      { path: "src/ledger/mod.rs", relationship: "same-domain", strength: 75 }
    ];
    transitiveFiles = ["src/ledger/journal.rs"];
    likelyUpdates = ["src/main.rs"];
  } else if (isPython) {
    nearbyTest = `tests/test_predict.py`;
    directDeps = [
      { path: "app/main.py", relationship: "imported-by", strength: 85 },
      { path: "app/api/endpoints.py", relationship: "co-changed", strength: 60 }
    ];
    transitiveFiles = ["app/api/schemas.py"];
    likelyUpdates = ["app/main.py"];
  }

  // Keep the sample internally consistent, as a real analysis is: the target never lists
  // itself, and its own terms match the fragile-module card for the same file.
  directDeps = directDeps.filter((edge) => edge.path !== filePath);
  transitiveFiles = transitiveFiles.filter((path) => path !== filePath);
  const direct = directDeps.filter((edge) => edge.relationship === "imported-by").length;
  const spread: ScoreFactor[] = [
    { label: "Direct dependents", evidence: `${direct} non-test file${direct === 1 ? "" : "s"} import${direct === 1 ? "s" : ""} it`, points: Math.min(40, direct * 8), maxPoints: 40 },
    {
      label: "Transitive dependents",
      evidence: `${transitiveFiles.length} more file${transitiveFiles.length === 1 ? " reaches" : "s reach"} it through a chain of imports`,
      points: Math.min(20, transitiveFiles.length * 2),
      maxPoints: 20
    }
  ];
  const fragile = DEMO_REPOS.find((demo) => demo.analysis.id === analysisId)?.analysis.fragileModules.find((module) => module.path === filePath);
  const target = isRust ? 38 : isPython ? 78 : 45;
  const own = fragile?.breakdown
    ? fragile.breakdown.filter((factor) => factor.label !== "Fan-in")
    : ownFactors(Math.max(0, target - spread.reduce((sum, factor) => sum + factor.points, 0)));
  const riskBreakdown = [...own, ...spread];
  const risk = Math.min(100, riskBreakdown.reduce((sum, factor) => sum + factor.points, 0));
  const band = risk >= 70 ? "high" : risk >= 40 ? "moderate" : "low";
  const changedRecently = (own.find((factor) => factor.label === "Recent churn")?.points ?? 0) > 0;
  const tested = (own.find((factor) => factor.label === "Test coverage")?.points ?? 0) === 0;
  // Co-change needs commit history that touched this file.
  if (!changedRecently) directDeps = directDeps.filter((edge) => edge.relationship !== "co-changed");
  const coChanged = directDeps.filter((edge) => edge.relationship === "co-changed").length;

  const sentences = [
    direct ? `**${fileName}** is directly imported by ${direct} non-test file${direct === 1 ? "" : "s"}.` : `**${fileName}** has no detected direct dependents.`,
    coChanged ? `It has been changed alongside ${coChanged} other file${coChanged === 1 ? "" : "s"} in recent commits, suggesting implicit coupling.` : "",
    transitiveFiles.length ? `Changes could transitively affect ${transitiveFiles.length} more file${transitiveFiles.length === 1 ? "" : "s"}.` : "",
    `The breakage risk is **${band}** (${risk}/100).`,
    tested ? "" : "No test covers it yet: consider adding one before changing it."
  ];

  return {
    targetFile: filePath,
    directDependents: directDeps,
    transitiveFiles,
    impactRadius: direct + transitiveFiles.length,
    breakageRisk: risk,
    nearbyTests: tested ? [nearbyTest] : [],
    likelyUpdates: likelyUpdates.filter((path) => path !== filePath),
    riskBreakdown,
    graphSource: "imports",
    explanation: sentences.filter(Boolean).join(" ")
  };
}

