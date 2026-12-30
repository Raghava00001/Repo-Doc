import type { ArchitectureExplanation, DataFlowStep, DomainGroup, FragileModule, NormalizedRepoModel } from "@repo-doctor/shared";
import type { DeterministicAnalysis } from "./analyzer.js";
import { isSourceFile, isTestPath } from "./risk.js";

/**
 * Generates a "Senior Engineer Explanation" of a repository.
 * All analysis is deterministic — AI is only used downstream to re-phrase.
 */
export function buildArchitectureExplanation(
  model: NormalizedRepoModel,
  analysis: DeterministicAnalysis
): ArchitectureExplanation {
  const domains = detectDomains(model, analysis);
  const dataFlow = inferDataFlow(model, analysis, domains);
  const startHere = pickStartFiles(analysis);
  const avoidFirst = pickAvoidFiles(model, analysis);
  const summary = buildSummary(model, analysis, domains);
  const riskNarrative = buildRiskNarrative(analysis);

  return { summary, domains, dataFlow, startHere, avoidFirst, riskNarrative };
}

// --- Domain Detection ---

function detectDomains(model: NormalizedRepoModel, analysis: DeterministicAnalysis): DomainGroup[] {
  const sourcePaths = model.files
    .filter((f) => isSourceFile(f.path) || isSqlFile(f.path))
    .map((f) => f.path);

  // Group files by their immediate parent directory
  const dirMap = new Map<string, string[]>();
  for (const path of sourcePaths) {
    const parts = path.split("/");
    // Use the deepest meaningful directory segment for grouping
    let dir: string;
    if (parts.length >= 3) {
      // e.g. "src/services" from "src/services/foo.ts"
      dir = parts.slice(0, -1).join("/");
    } else if (parts.length === 2) {
      dir = parts[0];
    } else {
      dir = "root";
    }
    if (!dirMap.has(dir)) dirMap.set(dir, []);
    dirMap.get(dir)!.push(path);
  }

  // Convert to domain groups
  const domains: DomainGroup[] = [];
  for (const [dir, files] of dirMap) {
    if (files.length === 0) continue;

    const name = humanizeDirName(dir);
    const purpose = inferDomainPurpose(dir, files);
    const isEntryDomain = files.some((f) => analysis.entryPoints.includes(f));

    domains.push({ name, purpose, files, isEntryDomain });
  }

  // Sort: entry domains first, then by file count descending
  domains.sort((a, b) => {
    if (a.isEntryDomain !== b.isEntryDomain) return a.isEntryDomain ? -1 : 1;
    return b.files.length - a.files.length;
  });

  return domains.slice(0, 8);
}

function humanizeDirName(dir: string): string {
  const parts = dir.split("/");
  const last = parts[parts.length - 1];
  if (!last || last === "root") return "Root";

  // Common mappings
  const names: Record<string, string> = {
    src: "Source Root",
    lib: "Library / Utilities",
    services: "Services Layer",
    routes: "API Routes",
    controllers: "Controllers",
    middleware: "Middleware",
    models: "Data Models",
    components: "UI Components",
    pages: "Pages / Views",
    utils: "Utilities",
    config: "Configuration",
    prisma: "Database Schema",
    test: "Tests",
    tests: "Tests",
    api: "API Module",
    web: "Web Module",
    cmd: "Command Entry",
  };

  return names[last.toLowerCase()] ?? last.charAt(0).toUpperCase() + last.slice(1);
}

function inferDomainPurpose(dir: string, files: string[]): string {
  const dirLower = dir.toLowerCase();
  if (dirLower.includes("route") || dirLower.includes("controller")) {
    return "Handles incoming HTTP requests and response shaping.";
  }
  if (dirLower.includes("service")) {
    return "Contains core business logic and orchestration.";
  }
  if (dirLower.includes("middleware")) {
    return "Handles cross-cutting concerns like auth, logging, and validation.";
  }
  if (dirLower.includes("model") || dirLower.includes("prisma")) {
    return "Defines data structures and database schema.";
  }
  if (dirLower.includes("component")) {
    return "Reusable UI components for the frontend.";
  }
  if (dirLower.includes("page") || dirLower.includes("view")) {
    return "Top-level page components that compose the user interface.";
  }
  if (dirLower.includes("lib") || dirLower.includes("util")) {
    return "Shared helper functions and utilities.";
  }
  if (dirLower.includes("config")) {
    return "Application configuration and environment setup.";
  }
  if (dirLower.includes("test")) {
    return "Test suites and test utilities.";
  }

  const extensions = new Set(files.map((f) => f.split(".").pop()?.toLowerCase()));
  if (extensions.has("tsx") || extensions.has("jsx")) {
    return "Contains React components and UI logic.";
  }

  return `Contains ${files.length} file${files.length > 1 ? "s" : ""} related to ${dir.split("/").pop()}.`;
}

// --- Data Flow Inference ---

/**
 * With a parsed import graph, the flow is a real path: each step is a file the previous
 * step imports, chosen to move into a new folder (a new layer) and favouring files many
 * others depend on. Without one, it falls back to folder-name guesses, marked unverified.
 */
function inferDataFlow(
  model: NormalizedRepoModel,
  analysis: DeterministicAnalysis,
  domains: DomainGroup[]
): DataFlowStep[] {
  const traced = model.importGraph ? traceImportFlow(model.importGraph, analysis.entryPoints) : [];
  if (traced.length >= 2) return traced;
  return guessFlowFromFolders(model, analysis, domains);
}

export function traceImportFlow(graph: Record<string, string[]>, entryPoints: string[], maxSteps = 5): DataFlowStep[] {
  const fanIn = new Map<string, number>();
  for (const [from, targets] of Object.entries(graph)) {
    if (isTestPath(from)) continue;
    for (const target of targets) fanIn.set(target, (fanIn.get(target) ?? 0) + 1);
  }

  const entry = entryPoints.find((path) => (graph[path]?.length ?? 0) > 0);
  if (!entry) return [];

  const steps: DataFlowStep[] = [
    { order: 1, label: "Entry Point", file: entry, description: `Execution starts in ${fileNameOf(entry)}.`, evidence: "Detected entry point", verified: true }
  ];
  const visited = new Set([entry]);
  const visitedDirs = new Set([dirOf(entry)]);
  let current = entry;

  while (steps.length < maxSteps) {
    const candidates = (graph[current] ?? []).filter((target) => !visited.has(target) && !isTestPath(target));
    if (candidates.length === 0) break;
    // Prefer a step into a folder not yet shown, then files that lead somewhere, then central ones.
    const score = (path: string) => (visitedDirs.has(dirOf(path)) ? 0 : 1000) + ((graph[path]?.length ?? 0) > 0 ? 100 : 0) + (fanIn.get(path) ?? 0);
    const next = [...candidates].sort((a, b) => score(b) - score(a) || a.localeCompare(b))[0];
    steps.push({
      order: steps.length + 1,
      label: layerLabel(next),
      file: next,
      description: `${fileNameOf(current)} hands off to ${fileNameOf(next)}${fanIn.get(next) && fanIn.get(next)! > 1 ? `, which ${fanIn.get(next)} files depend on` : ""}.`,
      evidence: `${current} imports ${next}`,
      verified: true
    });
    visited.add(next);
    visitedDirs.add(dirOf(next));
    current = next;
  }
  return steps;
}

function layerLabel(path: string): string {
  const dir = dirOf(path).toLowerCase();
  if (/route|controller|handler|endpoint|(^|\/)api($|\/)/.test(dir)) return "Request Routing";
  if (/service|usecase|domain|core/.test(dir)) return "Business Logic";
  if (/model|schema|prisma|db|repositor|entit|store/.test(dir)) return "Data Layer";
  if (/middleware/.test(dir)) return "Middleware";
  if (/component|page|view|ui/.test(dir)) return "User Interface";
  if (/util|lib|helper|common|shared/.test(dir)) return "Shared Utilities";
  return humanizeDirName(dirOf(path) || "root");
}

const GUESSED = "Guessed from folder names; no import between these steps was confirmed.";

function guessFlowFromFolders(
  model: NormalizedRepoModel,
  analysis: DeterministicAnalysis,
  domains: DomainGroup[]
): DataFlowStep[] {
  const steps: DataFlowStep[] = [];
  let order = 1;

  // Start with entry points
  for (const entry of analysis.entryPoints.slice(0, 2)) {
    const fileName = entry.split("/").pop() ?? entry;
    steps.push({
      order: order++,
      label: "Entry Point",
      file: entry,
      description: `The application boots from ${fileName}. Requests and commands enter here.`,
      evidence: "Detected entry point",
      verified: true
    });
  }

  // Look for route/controller domains
  const routeDomain = domains.find((d) => d.name.toLowerCase().includes("route") || d.name.toLowerCase().includes("controller"));
  if (routeDomain && routeDomain.files.length > 0) {
    steps.push({
      order: order++,
      label: "Request Routing",
      evidence: GUESSED,
      verified: false,
      file: routeDomain.files[0],
      description: `Incoming requests are dispatched through ${routeDomain.files.length} route file${routeDomain.files.length > 1 ? "s" : ""}.`
    });
  }

  // Look for service domains
  const serviceDomain = domains.find((d) => d.name.toLowerCase().includes("service"));
  if (serviceDomain && serviceDomain.files.length > 0) {
    steps.push({
      order: order++,
      label: "Business Logic",
      evidence: GUESSED,
      verified: false,
      file: serviceDomain.files[0],
      description: `Core logic lives in ${serviceDomain.files.length} service file${serviceDomain.files.length > 1 ? "s" : ""}. This is where data transforms and orchestration happen.`
    });
  }

  // Look for data/model domains
  const dataDomain = domains.find((d) =>
    d.name.toLowerCase().includes("model") ||
    d.name.toLowerCase().includes("schema") ||
    d.name.toLowerCase().includes("prisma")
  );
  if (dataDomain && dataDomain.files.length > 0) {
    steps.push({
      order: order++,
      label: "Data Layer",
      evidence: GUESSED,
      verified: false,
      file: dataDomain.files[0],
      description: `Data is persisted through the ${dataDomain.name} domain.`
    });
  }

  // If we found very few steps, add a generic one
  if (steps.length < 2) {
    const mainFile = model.files.find((f) => /readme/i.test(f.path));
    if (mainFile) {
      steps.push({
        order: order++,
        label: "Documentation",
      evidence: GUESSED,
      verified: false,
        file: mainFile.path,
        description: "Start with the README to understand the project's purpose and setup."
      });
    }
  }

  return steps;
}

// --- Start / Avoid Picks ---

function pickStartFiles(analysis: DeterministicAnalysis): string[] {
  const paths: string[] = [];

  // Entry points are always good starting points
  for (const ep of analysis.entryPoints.slice(0, 2)) {
    paths.push(ep);
  }

  // First items in reading order
  for (const step of analysis.readingOrder.slice(0, 3)) {
    if (!paths.includes(step.path)) {
      paths.push(step.path);
    }
  }

  return paths.slice(0, 4);
}

function pickAvoidFiles(model: NormalizedRepoModel, analysis: DeterministicAnalysis): string[] {
  const avoid: string[] = [];

  // Config files that are boilerplate
  for (const f of model.files) {
    if (/\.(lock|config\.(js|ts|mjs)|eslintrc|prettierrc)/i.test(f.path) && avoid.length < 3) {
      avoid.push(f.path);
    }
  }

  // Generated / auto-generated files
  for (const f of model.files) {
    if (/generated|(^|\/)(dist|build)\/|\.d\.ts$/i.test(f.path) && avoid.length < 5) {
      avoid.push(f.path);
    }
  }

  // High-risk files with complex internals (not relevant for first read)
  for (const fragile of analysis.fragileModules.slice(0, 2)) {
    if (!avoid.includes(fragile.path)) {
      avoid.push(fragile.path);
    }
  }

  return avoid.slice(0, 5);
}

// --- Narrative Builders ---

function buildSummary(model: NormalizedRepoModel, analysis: DeterministicAnalysis, domains: DomainGroup[]): string {
  const { fullName, description } = model.metadata;
  const stackText = [...analysis.stack.languages, ...analysis.stack.frameworks].join(", ") || "software";
  const domainNames = domains.slice(0, 4).map((d) => d.name).join(", ");
  const about = description?.trim();
  const desc = about ? ` ${about}${/[.!?\u2026]$/.test(about) ? "" : "."}` : "";
  const organized = domains.length
    ? ` The codebase is organized into ${domains.length} domain area${domains.length === 1 ? "" : "s"}: ${domainNames}${domains.length > 4 ? " and more" : ""}.`
    : "";

  return `${fullName} is a ${stackText} project.${desc}${organized} ` +
    `It has ${model.files.length} indexed file${model.files.length === 1 ? "" : "s"}, ${analysis.entryPoints.length} entry point${analysis.entryPoints.length !== 1 ? "s" : ""}, ` +
    `and a technical debt score of ${analysis.debtScore}/100 (${analysis.debtBand}).`;
}

function buildRiskNarrative(analysis: DeterministicAnalysis): string {
  if (analysis.fragileModules.length === 0) {
    return "No high-risk modules were detected. The codebase appears well-structured for its size.";
  }

  const top = analysis.fragileModules[0];
  const topName = top.path.split("/").pop() ?? top.path;

  let narrative = `The highest risk is concentrated in **${topName}** (${top.risk}/100)${riskCause(top)}. `;

  if (analysis.fragileModules.length > 1) {
    const otherNames = analysis.fragileModules.slice(1, 3).map((m) => m.path.split("/").pop()).join(" and ");
    narrative += `Other areas of concern include ${otherNames}. `;
  }

  if (analysis.debtScore >= 60) {
    narrative += `The overall debt score of ${analysis.debtScore}/100 suggests this codebase needs focused attention before adding new features.`;
  } else if (analysis.debtScore >= 35) {
    narrative += `The debt score of ${analysis.debtScore}/100 is moderate — manageable but worth monitoring.`;
  } else {
    narrative += `The debt score of ${analysis.debtScore}/100 is healthy — the project is in good shape.`;
  }

  return narrative;
}

/** Why a module ranks high: its flagged reasons or, when no threshold was crossed, its largest score term. */
function riskCause(module: FragileModule): string {
  if (module.reasons.length > 0) return ` due to ${module.reasons.slice(0, 2).join(" and ")}`;
  const largest = [...(module.breakdown ?? [])].sort((a, b) => b.points - a.points)[0];
  return largest && largest.points > 0 ? `, mostly from ${largest.label.toLowerCase()} (${largest.evidence})` : "";
}

// --- Utility ---

function dirOf(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

function fileNameOf(path: string): string {
  return path.split("/").pop() ?? path;
}

/** Migrations and schemas are not scored, but they belong in the domain map. */
function isSqlFile(path: string): boolean {
  return /\.sql$/.test(path) && !/(^|\/)(node_modules|dist|build|vendor)\//.test(path);
}
