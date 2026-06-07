import type { DebtBand, FragileModule, NormalizedRepoModel } from "@repo-doctor/shared";

export interface FileSignal {
  path: string;
  churn: number;
  imports: number;
  size: number;
  hasTests: boolean;
}

export function detectFragileModules(model: NormalizedRepoModel): FragileModule[] {
  const files = buildFileSignals(model);
  return files
    .map((file) => {
      const risk = Math.min(100, file.churn * 7 + file.imports * 4 + Math.floor(file.size / 80) + (file.hasTests ? 0 : 18));
      const reasons = [
        file.churn > 5 ? "high recent churn" : null,
        file.imports > 8 ? "many dependency edges" : null,
        file.size > 500 ? "large file size" : null,
        !file.hasTests ? "no nearby tests detected" : null
      ].filter(Boolean) as string[];

      return {
        path: file.path,
        risk,
        reasons,
        recommendedAction: risk > 70 ? "Split responsibilities and add characterization tests." : "Add ownership notes and targeted tests."
      };
    })
    .filter((module) => module.risk >= 35)
    .sort((a, b) => b.risk - a.risk)
    .slice(0, 8);
}

export function scoreTechnicalDebt(modules: FragileModule[]) {
  const average = modules.length ? modules.reduce((sum, module) => sum + module.risk, 0) / modules.length : 20;
  const score = Math.min(100, Math.round(average));
  return { score, band: bandForScore(score) };
}

export function buildFileSignals(model: NormalizedRepoModel): FileSignal[] {
  const changedFiles = new Map<string, number>();
  for (const commit of model.recentCommits) {
    for (const path of commit.filesChanged) {
      changedFiles.set(path, (changedFiles.get(path) ?? 0) + 1);
    }
  }

  const testRoots = new Set(
    model.files
      .filter((file) => /(\.test\.|\.spec\.|__tests__|\/test\/|\/tests\/)/i.test(file.path))
      .map((file) => file.path.toLowerCase())
  );

  return model.files
    .filter((file) => isSourceFile(file.path))
    .map((file) => ({
      path: file.path,
      churn: changedFiles.get(file.path) ?? 0,
      imports: estimateImportPressure(file.path, model),
      size: file.size,
      hasTests: hasNearbyTest(file.path, testRoots)
    }));
}

function estimateImportPressure(path: string, model: NormalizedRepoModel) {
  const baseName = path.split("/").pop()?.replace(/\.[^.]+$/, "").toLowerCase();
  if (!baseName) return 0;
  return model.files.filter((file) => file.path.toLowerCase().includes(baseName) && file.path !== path).length;
}

function hasNearbyTest(path: string, tests: Set<string>) {
  const normalized = path.toLowerCase().replace(/\.[^.]+$/, "");
  for (const test of tests) {
    if (test.includes(normalized) || normalized.includes(test.replace(/\.(test|spec)\.[^.]+$/, ""))) return true;
  }
  return false;
}

function isSourceFile(path: string) {
  return /\.(ts|tsx|js|jsx|py|java|go|rb|php|cs)$/.test(path) && !/node_modules|dist|build|coverage|vendor/.test(path);
}

function bandForScore(score: number): DebtBand {
  if (score >= 80) return "critical";
  if (score >= 60) return "risky";
  if (score >= 35) return "watch";
  return "healthy";
}
