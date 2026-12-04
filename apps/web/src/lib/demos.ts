import type { DependencyManifest, ImpactEdge, ImpactReport, RepoAnalysis, RepoFile } from "@repo-doctor/shared";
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

export const DEMO_REPOS: DemoRepo[] = [
  {
    label: "Payments Platform (TS)",
    title: "Payments Platform (TypeScript)",
    url: "https://github.com/acme/payments-platform",
    analysis: demoAnalysis,
    files: demoFiles,
    manifests: demoManifests
  },
  {
    label: "Actix Ledger (Rust)",
    title: "Actix Ledger (Rust)",
    url: "https://github.com/ledger-org/actix-ledger",
    analysis: rustAnalysis,
    files: rustFiles,
    manifests: rustManifests
  },
  {
    label: "FastAPI ML (Python)",
    title: "FastAPI ML Inference (Python)",
    url: "https://github.com/ml-labs/fastapi-ml-inference",
    analysis: pythonAnalysis,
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

  const risk = isRust ? 38 : isPython ? 78 : 45;
  const band = isRust ? "low" : isPython ? "high" : "moderate";

  return {
    targetFile: filePath,
    directDependents: directDeps,
    transitiveFiles,
    impactRadius: isRust ? 2 : isPython ? 4 : 3,
    breakageRisk: risk,
    nearbyTests: [nearbyTest],
    likelyUpdates,
    explanation: `**${fileName}** is directly used by ${directDeps.length} other files. It has been changed alongside related files in recent commits, suggesting implicit coupling. The breakage risk is estimated to be **${band}** (${risk}/100). Review dependents before merging.`
  };
}
