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

export interface FragileModule {
  path: string;
  risk: number;
  reasons: string[];
  recommendedAction: string;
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
  relationship: "imports" | "imported-by" | "co-changed" | "same-domain";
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
}

export interface ArchitectureExplanation {
  summary: string;
  domains: DomainGroup[];
  dataFlow: DataFlowStep[];
  startHere: string[];
  avoidFirst: string[];
  riskNarrative: string;
}

