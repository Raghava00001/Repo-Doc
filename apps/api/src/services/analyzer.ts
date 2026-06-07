import type { ActionSuggestion, ArchitectureExplanation, NormalizedRepoModel, ReadingStep, StackDetection } from "@repo-doctor/shared";
import { detectFragileModules, scoreTechnicalDebt } from "./risk.js";
import { buildArchitectureExplanation } from "./explanation.js";

export interface DeterministicAnalysis {
  projectSummary: string;
  stack: StackDetection;
  entryPoints: string[];
  readingOrder: ReadingStep[];
  fragileModules: ReturnType<typeof detectFragileModules>;
  debtScore: number;
  debtBand: ReturnType<typeof scoreTechnicalDebt>["band"];
  readFirst: ActionSuggestion[];
  fixFirst: ActionSuggestion[];
  architecture: ArchitectureExplanation;
}

export function analyzeRepository(model: NormalizedRepoModel): DeterministicAnalysis {
  const stack = detectStack(model);
  const entryPoints = detectEntryPoints(model);
  const readingOrder = buildReadingOrder(model, entryPoints);
  const fragileModules = detectFragileModules(model);
  const debt = scoreTechnicalDebt(fragileModules);
  const readFirst = readingOrder.slice(0, 3).map<ActionSuggestion>((step, index) => ({
    title: index === 0 ? "Start here" : "Read next",
    target: step.path,
    reason: step.why,
    priority: index === 0 ? "now" : "next"
  }));
  const fixFirst = fragileModules.slice(0, 3).map<ActionSuggestion>((module, index) => ({
    title: index === 0 ? "Fix first" : "Reduce risk",
    target: module.path,
    reason: module.recommendedAction,
    priority: index === 0 ? "now" : "next"
  }));

  const partial = {
    projectSummary: summarizeDeterministically(model, stack),
    stack,
    entryPoints,
    readingOrder,
    fragileModules,
    debtScore: debt.score,
    debtBand: debt.band,
    readFirst,
    fixFirst
  };

  const architecture = buildArchitectureExplanation(model, partial as DeterministicAnalysis);

  return { ...partial, architecture };
}

export function detectStack(model: NormalizedRepoModel): StackDetection {
  const allFiles = model.files.map((file) => file.path.toLowerCase());
  const dependencies = new Set(model.manifests.flatMap((manifest) => [...manifest.dependencies, ...manifest.devDependencies]));
  const languages = new Set<string>();
  const frameworks = new Set<string>();
  const packageManagers = new Set<string>();
  const databases = new Set<string>();

  // Languages detection
  if (allFiles.some((file) => /\.(ts|tsx)$/.test(file))) languages.add("TypeScript");
  if (allFiles.some((file) => /\.(js|jsx)$/.test(file))) languages.add("JavaScript");
  if (allFiles.some((file) => file.endsWith(".py"))) languages.add("Python");
  if (allFiles.some((file) => file.endsWith(".java"))) languages.add("Java");
  if (allFiles.some((file) => file.endsWith(".go") || file.endsWith("go.mod"))) languages.add("Go");
  if (allFiles.some((file) => file.endsWith(".rs") || file.endsWith("cargo.toml"))) languages.add("Rust");
  if (allFiles.some((file) => /\.(cpp|cc|cxx|h|hpp)$/.test(file))) languages.add("C++");
  if (allFiles.some((file) => file.endsWith(".rb"))) languages.add("Ruby");
  if (allFiles.some((file) => file.endsWith(".php"))) languages.add("PHP");

  // Frameworks detection
  if (dependencies.has("react")) frameworks.add("React");
  if (dependencies.has("next")) frameworks.add("Next.js");
  if (dependencies.has("express")) frameworks.add("Express");
  if (dependencies.has("@nestjs/core")) frameworks.add("NestJS");
  if (dependencies.has("spring-boot-starter-web")) frameworks.add("Spring Boot");
  if (dependencies.has("django") || allFiles.some((file) => file.includes("manage.py"))) frameworks.add("Django");
  if (dependencies.has("fastapi") || dependencies.has("uvicorn")) frameworks.add("FastAPI");
  if (dependencies.has("vue") || allFiles.some((file) => file.endsWith(".vue"))) frameworks.add("Vue");
  if (dependencies.has("svelte") || allFiles.some((file) => file.endsWith(".svelte"))) frameworks.add("Svelte");
  if (dependencies.has("@angular/core")) frameworks.add("Angular");
  if (dependencies.has("tailwindcss") || allFiles.some((file) => file.includes("tailwind.config"))) frameworks.add("Tailwind CSS");
  
  // Go & Rust specific packages
  if (dependencies.has("github.com/gin-gonic/gin")) frameworks.add("Gin");
  if (dependencies.has("github.com/gofiber/fiber")) frameworks.add("Fiber");
  if (dependencies.has("actix-web")) frameworks.add("Actix-web");
  if (dependencies.has("rocket")) frameworks.add("Rocket");

  // Package Managers detection
  model.manifests.forEach((manifest) => {
    if (manifest.ecosystem === "npm") packageManagers.add("npm");
    else if (manifest.ecosystem === "cargo") packageManagers.add("cargo");
    else if (manifest.ecosystem === "go") packageManagers.add("go modules");
    else if (manifest.ecosystem === "python") packageManagers.add("pip/poetry");
    else packageManagers.add(manifest.ecosystem);
  });
  if (allFiles.some((file) => file.endsWith("yarn.lock"))) packageManagers.add("yarn");
  if (allFiles.some((file) => file.endsWith("pnpm-lock.yaml"))) packageManagers.add("pnpm");

  // Databases detection
  ["pg", "postgres", "postgresql", "prisma", "mongoose", "mysql2", "mysql", "sqlite", "sqlite3", "redis", "mongodb", "dynamodb"].forEach((dep) => {
    const hasDep = dependencies.has(dep) || allFiles.some((file) => file.includes(dep));
    if (hasDep) {
      if (dep === "pg" || dep === "postgres" || dep === "postgresql") databases.add("PostgreSQL");
      else if (dep === "mysql2" || dep === "mysql") databases.add("MySQL");
      else if (dep === "sqlite3" || dep === "sqlite") databases.add("SQLite");
      else if (dep === "mongoose" || dep === "mongodb") databases.add("MongoDB");
      else if (dep === "prisma") databases.add("Prisma ORM");
      else databases.add(dep.charAt(0).toUpperCase() + dep.slice(1));
    }
  });

  return {
    languages: [...languages],
    frameworks: [...frameworks],
    packageManagers: [...packageManagers],
    databases: [...databases],
    confidence: Math.min(100, 35 + languages.size * 15 + frameworks.size * 12 + model.manifests.length * 8)
  };
}

function detectEntryPoints(model: NormalizedRepoModel) {
  const candidates = [
    /src\/main\./,
    /src\/index\./,
    /src\/server\./,
    /src\/app\./,
    /app\/page\./,
    /pages\/index\./,
    /cmd\/.*\/main\.go$/,
    /main\.go$/,
    /src\/main\.rs$/,
    /src\/lib\.rs$/,
    /main\.py$/,
    /app\.py$/,
    /Application\.java$/
  ];
  return model.files
    .filter((file) => candidates.some((candidate) => candidate.test(file.path)))
    .map((file) => file.path)
    .slice(0, 8);
}

function buildReadingOrder(model: NormalizedRepoModel, entryPoints: string[]): ReadingStep[] {
  const preferred = [
    ...model.files.filter((file) => /(^|\/)README(\.md)?$/i.test(file.path)).map((file) => file.path),
    ...model.manifests.map((manifest) => manifest.path),
    ...entryPoints,
    ...model.files.filter((file) => /src\/(routes|controllers|services|lib|api)\//i.test(file.path)).map((file) => file.path)
  ];

  return [...new Set(preferred)].slice(0, 8).map((path, index) => ({
    order: index + 1,
    title: index === 0 ? "Orientation" : "Follow the execution path",
    path,
    why: reasonForReading(path)
  }));
}

function reasonForReading(path: string) {
  if (/README/i.test(path)) return "This is usually the fastest way to learn the project's intent and setup path.";
  if (/package\.json|pom\.xml|requirements\.txt|go\.mod/.test(path)) return "Dependency manifests reveal the stack, scripts, runtime assumptions, and integration surface.";
  if (/main|index|server|app/i.test(path)) return "Entry points show how the project boots and where requests or commands enter.";
  return "This file is likely to explain the next service or routing boundary.";
}

function summarizeDeterministically(model: NormalizedRepoModel, stack: StackDetection) {
  const stackText = [...stack.languages, ...stack.frameworks].join(", ") || "an unknown stack";
  return `${model.metadata.fullName} is a ${stackText} repository with ${model.files.length} indexed files, ${model.manifests.length} dependency manifests, and ${model.recentCommits.length} recent commits analyzed.`;
}

