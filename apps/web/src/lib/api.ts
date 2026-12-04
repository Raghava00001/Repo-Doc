import type { RepoAnalysis, ImpactReport, RepoFile, DependencyManifest } from "@repo-doctor/shared";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4000";

export interface AuthResponse {
  token: string;
  user: {
    id: string;
    email: string;
    name: string;
    role: string;
  };
}

export interface IndexJob {
  id: string;
  repositoryId: string;
  status: string;
  error?: string | null;
}

/** The session token is missing, expired or invalid: the caller should sign out. */
export class UnauthorizedError extends Error {}

async function request<T>(path: string, options: { token?: string; method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
  } catch {
    throw new Error(`Cannot reach the Repo Doctor API at ${API_URL}. Is it running?`);
  }

  if (!response.ok) {
    const message = await errorMessage(response);
    if (response.status === 401 && options.token) throw new UnauthorizedError("Your session has expired. Please sign in again.");
    throw new Error(message);
  }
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

export function register(email: string, password: string, name = "Repo Doctor User") {
  return request<AuthResponse>("/auth/register", { body: { email, password, name } });
}

export function login(email: string, password: string) {
  return request<AuthResponse>("/auth/login", { body: { email, password } });
}

export function startRepositoryIndex(url: string, token: string) {
  return request<{ repository: { id: string }; job: IndexJob }>("/repositories", { token, body: { url } });
}

export function getLatestAnalysis(repositoryId: string, token: string) {
  return request<{ analysis: RepoAnalysis }>(`/repositories/${encodeURIComponent(repositoryId)}/latest-analysis`, { token });
}

export function getIndexJob(repositoryId: string, token: string) {
  return request<{ job: IndexJob }>(`/repositories/${encodeURIComponent(repositoryId)}/job`, { token });
}

export function fetchImpact(analysisId: string, filePath: string, token: string) {
  return request<{ impact: ImpactReport; graphSource?: "imports" | "heuristic" }>(
    `/analysis/${encodeURIComponent(analysisId)}/impact`,
    { token, body: { filePath } }
  );
}

export function fetchAnalysisFiles(analysisId: string, token: string) {
  return request<{ files: RepoFile[]; manifests: DependencyManifest[]; truncated?: boolean }>(
    `/analysis/${encodeURIComponent(analysisId)}/files`,
    { token }
  );
}
