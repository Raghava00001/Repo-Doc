import type { ActionSuggestion, ArchitectureExplanation, NormalizedRepoModel, ReadingStep, StackDetection } from "@repo-doctor/shared";
import { detectFragileModules, isTestPath, scoreTechnicalDebt } from "./risk.js";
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
  const pathNames = new Set(allFiles.flatMap((file) => file.split("/").map((segment) => segment.replace(/\.[^.]*$/, ""))));
  // Frameworks and databases come from runtime dependencies: a library that uses Express
  // only in its tests is not an Express app.
  const dependencies = new Set(model.manifests.flatMap((manifest) => manifest.dependencies));
  const languages = new Set<string>();
  const frameworks = new Set<string>();
  const packageManagers = new Set<string>();
  const databases = new Set<string>();

  // Languages: count source files per language and ignore incidental ones (a single
  // Homebrew .rb formula doesn't make a Rust project "Ruby").
  const languageByExt: [RegExp, string][] = [
    [/\.(ts|tsx|mts|cts)$/, "TypeScript"],
    [/\.(js|jsx|mjs|cjs)$/, "JavaScript"],
    [/\.py$/, "Python"],
    [/\.(java|kt)$/, "Java"],
    [/\.go$/, "Go"],
    [/\.rs$/, "Rust"],
    [/\.(cpp|cc|cxx|hpp)$/, "C++"],
    [/\.rb$/, "Ruby"],
    [/\.php$/, "PHP"],
    [/\.cs$/, "C#"]
  ];
  const languageCounts = new Map<string, number>();
  for (const file of allFiles) {
    if (/(^|\/)(node_modules|vendor|dist|build)\//.test(file)) continue;
    const language = languageByExt.find(([pattern]) => pattern.test(file))?.[1];
    if (language) languageCounts.set(language, (languageCounts.get(language) ?? 0) + 1);
  }
  const totalSource = [...languageCounts.values()].reduce((a, b) => a + b, 0);
  [...languageCounts.entries()]
    .sort((x, y) => y[1] - x[1])
    .forEach(([language, count], rank) => {
      if (rank === 0 || count >= 3 || count / totalSource >= 0.05) languages.add(language);
    });

  // Frameworks detection
  if (dependencies.has("react")) frameworks.add("React");
  if (dependencies.has("next")) frameworks.add("Next.js");
  if (dependencies.has("express")) frameworks.add("Express");
  if (dependencies.has("@nestjs/core")) frameworks.add("NestJS");
  if (dependencies.has("spring-boot-starter-web")) frameworks.add("Spring Boot");
  if (dependencies.has("django") || allFiles.some((file) => file === "manage.py" || file.endsWith("/manage.py"))) frameworks.add("Django");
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
    // Path evidence must be a whole file or directory name ("prisma/", "redis.ts"); a substring
    // check would read "ripgrep", "upgrade" or ".jpg" as Postgres.
    const hasDep = dependencies.has(dep) || pathNames.has(dep) || (dep === "prisma" && allFiles.some((file) => file.endsWith("schema.prisma")));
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

const NOT_AN_ENTRY_DIR = /(^|\/)(tests?|__tests__|_?examples?|benches|docs?|docs_src|testdata|fixtures|node_modules)\//;
const SOURCE_EXTENSIONS = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "py", "go", "rs"];

/**
 * Entry points, best evidence first: what the manifests declare (resolved to source
 * files), then files whose path follows a framework or language convention.
 */
function detectEntryPoints(model: NormalizedRepoModel) {
  const files = new Set(model.files.map((file) => file.path));
  const declared = model.manifests.flatMap((manifest) => manifest.declaredEntries ?? []).map((stem) => resolveDeclaredEntry(stem, files));
  const conventional = conventionalEntryPoints(model);
  return [...new Set([...declared.filter((path): path is string => path !== null && !NOT_AN_ENTRY_DIR.test(path)), ...conventional])].slice(0, 8);
}

/**
 * A declared path points at build output or omits the extension: "./dist/source/index.js"
 * is source/index.ts, "flask/cli" is src/flask/cli.py. Try those mappings in order.
 */
export function resolveDeclaredEntry(stem: string, files: Set<string>): string | null {
  const outDir = /(^|\/)(dist|build|lib|out|distribution)\//;
  const bases = [stem, stem.replace(outDir, "$1"), stem.replace(outDir, "$1src/")];
  for (const base of new Set(bases)) {
    const bare = base.replace(/\.d\.ts$/, "").replace(/\.(m|c)?jsx?$/, "");
    const slash = bare.lastIndexOf("/");
    const srcVariant = slash === -1 ? `src/${bare}` : `${bare.slice(0, slash)}/src/${bare.slice(slash + 1)}`;
    const candidates = [
      base,
      ...SOURCE_EXTENSIONS.map((ext) => `${bare}.${ext}`),
      ...["ts", "tsx", "js", "mjs", "cjs"].map((ext) => `${bare}/index.${ext}`),
      `${bare}/__init__.py`,
      `src/${bare}.py`,
      `src/${bare}/__init__.py`,
      `${srcVariant}.py`
    ];
    const hit = candidates.find((candidate) => files.has(candidate) && !candidate.endsWith(".d.ts"));
    if (hit) return hit;
  }
  return null;
}

function conventionalEntryPoints(model: NormalizedRepoModel) {
  const candidates = [
    /(^|\/)(src|source|lib)\/(main|index|server|app)\.(ts|tsx|js|jsx|mjs|cjs)$/,
    /^(index|main|server|app)\.(ts|js|mjs|cjs)$/,
    /(^|\/)__main__\.py$/,
    /^(src\/)?[\w-]+\/__init__\.py$/,
    /(^|\/)main\.rs$/,
    /(^|\/)(src\/)?app\/layout\.(tsx|jsx|ts|js)$/,
    /app\/page\./,
    /pages\/(index|_app)\./,
    /cmd\/.*\/main\.go$/,
    /main\.go$/,
    /src\/lib\.rs$/,
    /main\.py$/,
    /app\.py$/,
    /Application\.java$/
  ];
  return model.files
    .filter((file) => !NOT_AN_ENTRY_DIR.test(file.path) && !isTestPath(file.path))
    .filter((file) => candidates.some((candidate) => candidate.test(file.path)))
    .map((file) => file.path)
    // Shallow paths first: the top-level entry beats a nested one.
    .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))
    .slice(0, 8);
}

function buildReadingOrder(model: NormalizedRepoModel, entryPoints: string[]): ReadingStep[] {
  const readmes = shallowFirst(model.files.map((file) => file.path).filter((path) => README.test(path)));
  const manifests = shallowFirst(model.manifests.map((manifest) => manifest.path));
  // One README and one manifest, then code. A monorepo has one of each per package, and
  // listing them all would leave no room for the entry points.
  const preferred = [
    ...readmes.slice(0, 1),
    ...manifests.slice(0, 1),
    ...entryPoints.slice(0, 4),
    ...model.files.map((file) => file.path).filter((path) => /(^|\/)src\/(routes|controllers|services|lib|api)\//i.test(path) && !isTestPath(path)),
    ...entryPoints.slice(4),
    ...manifests.slice(1)
  ];

  return [...new Set(preferred)].slice(0, 8).map((path, index) => ({
    order: index + 1,
    title: index === 0 ? "Orientation" : "Follow the execution path",
    path,
    why: reasonForReading(path, entryPoints)
  }));
}

const README = /(^|\/)README(\.(md|mdx|markdown|rst|adoc|txt))?$/i;

/** Root-level files before nested ones; otherwise the original order. */
function shallowFirst(paths: string[]) {
  return [...paths].sort((a, b) => a.split("/").length - b.split("/").length);
}

function reasonForReading(path: string, entryPoints: string[]) {
  if (README.test(path)) return "This is usually the fastest way to learn the project's intent and setup path.";
  if (/(^|\/)(package\.json|pom\.xml|requirements\.txt|pyproject\.toml|Cargo\.toml|go\.mod)$/.test(path)) return "Dependency manifests reveal the stack, scripts, runtime assumptions, and integration surface.";
  if (entryPoints.includes(path)) return "Entry points show how the project boots and where requests or commands enter.";
  return "This file is likely to explain the next service or routing boundary.";
}

function summarizeDeterministically(model: NormalizedRepoModel, stack: StackDetection) {
  const stackText = [...stack.languages, ...stack.frameworks].join(", ") || "an unknown stack";
  return `${model.metadata.fullName} is a ${stackText} repository with ${model.files.length} indexed files, ${model.manifests.length} dependency manifests, and ${model.recentCommits.length} recent commits analyzed.`;
}
