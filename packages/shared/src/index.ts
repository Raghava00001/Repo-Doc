export type JobStatus = "queued" | "fetching" | "modeling" | "summarizing" | "scoring" | "ready" | "failed";

export type DebtBand = "healthy" | "watch" | "risky" | "critical";

export interface RepoMetadata {
  owner: string;
  name: string;
  fullName: string;
  url: string;
  defaultBranch: string;
  description: string | null;
  stars: number;
  forks: number;
  lastCommitSha: string | null;
}

export interface RepoFile {
  path: string;
  size: number;
  extension: string;
}

export interface DependencyManifest {
  path: string;
  ecosystem: string;
  dependencies: string[];
  devDependencies: string[];
  /**
   * Entry points the manifest itself declares (package.json main/exports/bin, pyproject
   * console scripts, Cargo [[bin]] paths, the Go module's root file), as repo-relative
   * path stems. The analyzer resolves them to files and ranks them above path guesses.
   */
  declaredEntries?: string[];
}

export interface RecentCommit {
  sha: string;
  message: string;
  author: string;
  committedAt: string;
  filesChanged: string[];
}

export interface NormalizedRepoModel {
  metadata: RepoMetadata;
  files: RepoFile[];
  manifests: DependencyManifest[];
  recentCommits: RecentCommit[];
  /**
   * Parsed internal imports: source file -> repo files it imports. Absent when sources
   * could not be downloaded (very large repos) or for indexes created before v1.1.
   */
  importGraph?: Record<string, string[]>;
  /** True when the file listing was capped and some files were not indexed. */
  truncated?: boolean;
}

export interface ReadingStep {
  order: number;
  title: string;
  path: string;
  why: string;
}

/**
 * One term of a score, with the evidence behind it, so every number the UI shows can be
 * traced back to how it was calculated.
 */
export interface ScoreFactor {
  /** What is measured, e.g. "Recent churn". */
  label: string;
  /** The observed value in words, e.g. "changed in 4 of the last 30 commits". */
  evidence: string;
  points: number;
  maxPoints: number;
}

export interface FragileModule {
  path: string;
  risk: number;
  reasons: string[];
  recommendedAction: string;
  /** How `risk` was calculated. Absent on analyses created before v1.2. */
  breakdown?: ScoreFactor[];
}

export interface RoadmapItem {
  title: string;
  impact: "low" | "medium" | "high";
  effort: "small" | "medium" | "large";
  rationale: string;
}

export interface DependencyEdge {
  from: string;
  to: string;
  kind: "runtime" | "dev" | "internal" | "data";
}

export interface StackDetection {
  languages: string[];
  frameworks: string[];
  packageManagers: string[];
  databases: string[];
  confidence: number;
}

export interface ActionSuggestion {
  title: string;
  target: string;
  reason: string;
  priority: "now" | "next" | "later";
}

export interface RepoAnalysis {
  id: string;
  repositoryId: string;
  projectSummary: string;
  stack: StackDetection;
  entryPoints: string[];
  readingOrder: ReadingStep[];
  fragileModules: FragileModule[];
  debtScore: number;
  debtBand: DebtBand;
  readFirst: ActionSuggestion[];
  fixFirst: ActionSuggestion[];
  aiExplanation: string;
  architecture: ArchitectureExplanation;
  generatedAt: string;
}

// --- Impact Analysis ---

export interface ImpactEdge {
  path: string;
  /** "tested-by": a test file imports the target; it is listed but never counted as a dependent. */
  relationship: "imports" | "imported-by" | "tested-by" | "co-changed" | "same-domain";
  strength: number;
}

export interface ImpactReport {
  targetFile: string;
  directDependents: ImpactEdge[];
  transitiveFiles: string[];
  impactRadius: number;
  breakageRisk: number;
  nearbyTests: string[];
  likelyUpdates: string[];
  explanation: string;
  /** How `breakageRisk` was calculated. */
  riskBreakdown?: ScoreFactor[];
  /** "imports": edges are parsed imports. "heuristic": path-name guesses, shown with a warning. */
  graphSource?: "imports" | "heuristic";
}

// --- Senior Engineer Explanation ---

export interface DomainGroup {
  name: string;
  purpose: string;
  files: string[];
  isEntryDomain: boolean;
}

export interface DataFlowStep {
  order: number;
  label: string;
  file: string;
  description: string;
  /**
   * Why this step is in the flow. With a parsed import graph it names the import that
   * links it to the previous step; otherwise it says the step was guessed from folder names.
   */
  evidence?: string;
  /** True when the link to the previous step is a parsed import, not a naming guess. */
  verified?: boolean;
}

export interface ArchitectureExplanation {
  summary: string;
  domains: DomainGroup[];
  dataFlow: DataFlowStep[];
  startHere: string[];
  avoidFirst: string[];
  riskNarrative: string;
}

