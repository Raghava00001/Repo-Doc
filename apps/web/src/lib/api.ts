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

export async function register(email: string, password: string, name = "Repo Doctor User") {
  return authRequest("/auth/register", { email, password, name });
}

export async function login(email: string, password: string) {
  return authRequest("/auth/login", { email, password });
}

async function authRequest(path: string, body: unknown): Promise<AuthResponse> {
  const response = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const message = await errorMessage(response);
    throw new Error(message);
  }

  return response.json();
}

export async function startRepositoryIndex(url: string, token: string) {
  const response = await fetch(`${API_URL}/repositories`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ url })
  });

  if (!response.ok) {
    const message = await errorMessage(response);
    throw new Error(message);
  }

  return response.json();
}

export async function getLatestAnalysis(repositoryId: string, token: string): Promise<{ analysis: RepoAnalysis }> {
  const response = await fetch(`${API_URL}/repositories/${repositoryId}/latest-analysis`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok) {
    const message = await errorMessage(response);
    throw new Error(message);
  }

  return response.json();
}

export async function getIndexJob(repositoryId: string, token: string): Promise<{ job: IndexJob }> {
  const response = await fetch(`${API_URL}/repositories/${repositoryId}/job`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok) {
    const message = await errorMessage(response);
    throw new Error(message);
  }

  return response.json();
}

async function errorMessage(response: Response) {
  try {
    const payload = await response.json();
    return payload.error ?? "Request failed";
  } catch {
    return "Request failed";
  }
}

export async function fetchImpact(analysisId: string, filePath: string, token: string): Promise<{ impact: ImpactReport }> {
  const response = await fetch(`${API_URL}/analysis/${analysisId}/impact`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ filePath })
  });

  if (!response.ok) {
    const message = await errorMessage(response);
    throw new Error(message);
  }

  return response.json();
}

export async function fetchAnalysisFiles(analysisId: string, token: string): Promise<{ files: RepoFile[]; manifests: DependencyManifest[] }> {
  const response = await fetch(`${API_URL}/analysis/${analysisId}/files`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok) {
    const message = await errorMessage(response);
    throw new Error(message);
  }

  return response.json();
}


