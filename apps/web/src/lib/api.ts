import type { RepoAnalysis, ImpactReport, RepoFile, DependencyManifest } from "@repo-doctor/shared";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4000";

/**
 * The hosted demo (GitHub Pages) is a static build with no API behind it: it shows the
 * sample analyses only and never tries to reach a server.
 */
export const DEMO_ONLY = import.meta.env.VITE_DEMO_ONLY === "true";

export interface User {
  id: string;
  email: string;
  name: string;
  role: string;
  hasGithubToken: boolean;
}

export interface IndexJob {
  id: string;
  repositoryId: string;
  status: string;
  error?: string | null;
}

/** A repository the user has indexed, with its newest job and analysis (each list holds at most one). */
export interface RepositorySummary {
  id: string;
  name: string;
  url: string;
  jobs: IndexJob[];
  analyses: { id: string }[];
}

/** True while a worker still has the job ahead of it or in hand. */
export function isJobActive(job: Pick<IndexJob, "status"> | null | undefined): boolean {
  return Boolean(job) && job!.status !== "ready" && job!.status !== "failed";
}

/** The session is missing, expired or invalid: the caller should sign out. */
export class UnauthorizedError extends Error {}

/**
 * Every call carries the httpOnly session cookie (credentials: "include"); the token is
 * never visible to page scripts. The X-Requested-With header satisfies the API's CSRF check.
 */
async function request<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { "X-Requested-With": "repo-doctor" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
      headers,
      credentials: "include",
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
  } catch {
    throw new Error(`Cannot reach the Repo Doctor API at ${API_URL}. Is it running?`);
  }

  if (!response.ok) {
    const message = await errorMessage(response);
    if (response.status === 401 && !path.startsWith("/auth/login")) throw new UnauthorizedError("Your session has expired. Please sign in again.");
    throw new Error(message);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

async function errorMessage(response: Response) {
  try {
    const payload = await response.json();
    return payload.error ?? `Request failed (${response.status})`;
  } catch {
    return `Request failed (${response.status})`;
  }
}

// --- Session ---

export function register(email: string, password: string, name = "Repo Doctor User") {
  return request<{ user: User }>("/auth/register", { body: { email, password, name } });
}

export function login(email: string, password: string) {
  return request<{ user: User }>("/auth/login", { body: { email, password } });
}

export function logout() {
  return request<void>("/auth/logout", { method: "POST" });
}

/** The signed-in user, or null when there is no valid session. */
export async function getCurrentUser(): Promise<User | null> {
  try {
    return (await request<{ user: User }>("/auth/me")).user;
  } catch (error) {
    if (error instanceof UnauthorizedError) return null;
    throw error;
  }
}

export function saveGithubToken(token: string) {
  return request<{ user: User; githubLogin: string | null }>("/auth/github-token", { method: "PUT", body: { token } });
}

export function removeGithubToken() {
  return request<{ user: User }>("/auth/github-token", { method: "DELETE" });
}

// --- Repositories & analysis ---

export function startRepositoryIndex(url: string) {
  return request<{ repository: { id: string }; job: IndexJob }>("/repositories", { body: { url } });
}

export function listRepositories() {
  return request<{ repositories: RepositorySummary[] }>("/repositories");
}

export function getLatestAnalysis(repositoryId: string) {
  return request<{ analysis: RepoAnalysis }>(`/repositories/${encodeURIComponent(repositoryId)}/latest-analysis`);
}

export function getIndexJob(repositoryId: string) {
  return request<{ job: IndexJob }>(`/repositories/${encodeURIComponent(repositoryId)}/job`);
}

export function fetchImpact(analysisId: string, filePath: string) {
  return request<{ impact: ImpactReport; graphSource?: "imports" | "heuristic" }>(`/analysis/${encodeURIComponent(analysisId)}/impact`, {
    body: { filePath }
  });
}

export function fetchAnalysisFiles(analysisId: string) {
  return request<{ files: RepoFile[]; manifests: DependencyManifest[]; truncated?: boolean; importGraph?: Record<string, string[]> | null }>(
    `/analysis/${encodeURIComponent(analysisId)}/files`
  );
}
