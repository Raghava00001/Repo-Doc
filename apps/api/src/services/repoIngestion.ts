import { Buffer } from "node:buffer";
import { Octokit } from "@octokit/rest";
import type { DependencyManifest, NormalizedRepoModel, RecentCommit, RepoFile, RepoMetadata } from "@repo-doctor/shared";
import { env } from "../config/env.js";
import { logger } from "../logger.js";
import { buildImportGraph, isParseableSource } from "./importGraph.js";
import { extractTarGz } from "./tarball.js";

const octokit = new Octokit({ auth: env.GITHUB_TOKEN || undefined });

async function withRetry<T>(fn: () => Promise<T>, retries = 3, delayMs = 500): Promise<T> {
  try {
    return await fn();
  } catch (error: any) {
    const isRateLimit = error?.status === 403 && (
      error?.headers?.["x-ratelimit-remaining"] === "0" || 
      String(error?.message).toLowerCase().includes("rate limit")
    );
    const isServerError = error?.status >= 500 || !error?.status;

    if ((isRateLimit || isServerError) && retries > 0) {
      let sleepTime = delayMs;
      if (isRateLimit && error?.headers?.["x-ratelimit-reset"]) {
        const resetTime = parseInt(error.headers["x-ratelimit-reset"], 10) * 1000;
        sleepTime = Math.max(resetTime - Date.now(), delayMs);
      }
      // Cap sleep time at 5 seconds for responsive local checks
      sleepTime = Math.min(sleepTime, 5000);
      
      await new Promise((resolve) => setTimeout(resolve, sleepTime));
      return withRetry(fn, retries - 1, delayMs * 2);
    }
    throw error;
  }
}

const MAX_FILES = 5000;
const MAX_REPO_SIZE_KB = 100_000; // skip source download above ~100 MB
const MAX_SOURCE_FILE_BYTES = 256 * 1024;
const MAX_SOURCE_FILES = 4000;

export function parseGitHubUrl(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new Error("Repository URL must be a GitHub repository URL");
  }
  const [owner, repo] = parsed.pathname.split("/").filter(Boolean);
  const host = parsed.hostname.toLowerCase();
  if ((host !== "github.com" && host !== "www.github.com") || !owner || !repo) {
    throw new Error("Repository URL must be a GitHub repository URL");
  }
  if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) {
    throw new Error("Repository URL contains an invalid owner or repository name");
  }
  return { owner, repo: repo.replace(/\.git$/, "") };
}

export async function ingestRepository(url: string): Promise<NormalizedRepoModel> {
  const { owner, repo } = parseGitHubUrl(url);
  const repository = await withRetry(() => octokit.repos.get({ owner, repo }));
  const defaultBranch = repository.data.default_branch;
  const branch = await withRetry(() => octokit.repos.getBranch({ owner, repo, branch: defaultBranch }));
  const headSha = branch.data.commit.sha;
  const tree = await withRetry(() => octokit.git.getTree({ owner, repo, tree_sha: headSha, recursive: "true" }));
  const blobs = tree.data.tree.filter((item) => item.type === "blob" && item.path);
  const files = blobs
    .map<RepoFile>((item) => ({
      path: item.path as string,
      size: item.size ?? 0,
      extension: extensionFor(item.path as string)
    }))
    .slice(0, MAX_FILES);
  const truncated = Boolean(tree.data.truncated) || blobs.length > MAX_FILES;

  const sources = await fetchSources(owner, repo, headSha, repository.data.size, files);
  const commits = await fetchRecentCommits(owner, repo);
  const manifests = await fetchDependencyManifests(owner, repo, files, sources);
  const importGraph = sources ? buildGraphFromSources(sources, files) : undefined;

  const metadata: RepoMetadata = {
    owner,
    name: repo,
    fullName: `${owner}/${repo}`,
    url: repository.data.html_url,
    defaultBranch,
    description: repository.data.description,
    stars: repository.data.stargazers_count,
    forks: repository.data.forks_count,
    lastCommitSha: commits[0]?.sha ?? headSha
  };

  return { metadata, files, manifests, recentCommits: commits, importGraph, truncated };
}

/**
 * Download the repository once as a tarball and keep the text we need (source files
 * and manifests). Returns null when the repo is too large or the download fails, in
 * which case analysis falls back to path heuristics.
 */
async function fetchSources(owner: string, repo: string, ref: string, repoSizeKb: number, files: RepoFile[]) {
  if (repoSizeKb > MAX_REPO_SIZE_KB) {
    logger.warn({ owner, repo, repoSizeKb }, "repository too large for source download; using heuristic graph");
    return null;
  }

  const wanted = new Set(
    files
      .filter((file) => isDependencyManifest(file.path) || (isParseableSource(file.path) && file.size <= MAX_SOURCE_FILE_BYTES))
      .slice(0, MAX_SOURCE_FILES)
      .map((file) => file.path)
  );

  try {
    const response = await withRetry(() => octokit.repos.downloadTarballArchive({ owner, repo, ref }));
    const archive = Buffer.from(response.data as ArrayBuffer);
    const entries = extractTarGz(archive, { stripFirstSegment: true, include: (path) => wanted.has(path) });
    return new Map(entries.map((entry) => [entry.path, entry.content.toString("utf8")]));
  } catch (error) {
    logger.warn({ owner, repo, error: error instanceof Error ? error.message : error }, "source download failed; using heuristic graph");
    return null;
  }
}

function buildGraphFromSources(sources: Map<string, string>, files: RepoFile[]) {
  const code = new Map<string, string>();
  const goMods = new Map<string, string>();
  for (const [path, content] of sources) {
    if (path === "go.mod" || path.endsWith("/go.mod")) goMods.set(path, content);
    else if (isParseableSource(path)) code.set(path, content);
  }
  return buildImportGraph(code, files.map((file) => file.path), goMods);
}

async function fetchRecentCommits(owner: string, repo: string): Promise<RecentCommit[]> {
  // Each commit's file list costs one API call; authenticated tokens can afford more history.
  const depth = env.GITHUB_TOKEN ? 30 : 8;
  const commits = await withRetry(() => octokit.repos.listCommits({ owner, repo, per_page: depth }));
  return mapWithConcurrency(commits.data.slice(0, depth), 5, async (commit) => {
    const details = await withRetry(() => octokit.repos.getCommit({ owner, repo, ref: commit.sha }));
    return {
      sha: commit.sha,
      message: commit.commit.message.split("\n")[0] ?? "Commit",
      author: commit.commit.author?.name ?? "Unknown",
      committedAt: commit.commit.author?.date ?? new Date().toISOString(),
      filesChanged: details.data.files?.map((file) => file.filename).slice(0, 50) ?? []
    };
  });
}

async function fetchDependencyManifests(
  owner: string,
  repo: string,
  files: RepoFile[],
  sources: Map<string, string> | null
): Promise<DependencyManifest[]> {
  const manifestFiles = files.filter((file) => isDependencyManifest(file.path)).slice(0, 40);
  const manifests = await mapWithConcurrency(manifestFiles, 5, async (file) => {
    const content = sources?.get(file.path) ?? (await fetchTextFile(owner, repo, file.path));
    return parseManifest(file.path, content);
  });
  return manifests.filter(Boolean) as DependencyManifest[];
}

async function fetchTextFile(owner: string, repo: string, path: string) {
  const response = await withRetry(() => octokit.repos.getContent({ owner, repo, path }));
  if (Array.isArray(response.data) || response.data.type !== "file") return "";
  return Buffer.from(response.data.content, "base64").toString("utf8");
}

export async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

export function parseManifest(path: string, content: string): DependencyManifest | null {
  if (path.endsWith("package.json")) {
    const parsed = safeJson(content);
    return {
      path,
      ecosystem: "npm",
      dependencies: Object.keys(parsed.dependencies ?? {}),
      devDependencies: Object.keys(parsed.devDependencies ?? {})
    };
  }

  if (path.endsWith("requirements.txt")) {
    return {
      path,
      ecosystem: "python",
      dependencies: content
        .split("\n")
        .map((line) => line.trim().split(/[=<>~ ]/)[0])
        .filter(Boolean)
        .filter((line) => !line.startsWith("#")),
      devDependencies: []
    };
  }

  if (path.endsWith("go.mod")) {
    return {
      path,
      ecosystem: "go",
      dependencies: [...content.matchAll(/^\s*([a-zA-Z0-9_.\-/]+)\s+v/mg)].map((match) => match[1]),
      devDependencies: []
    };
  }

  if (path.endsWith("pom.xml")) {
    return {
      path,
      ecosystem: "maven",
      dependencies: [...content.matchAll(/<artifactId>(.*?)<\/artifactId>/g)].map((match) => match[1]).slice(1),
      devDependencies: []
    };
  }

  if (path.endsWith("Cargo.toml")) {
    const depsMatch = content.match(/\[dependencies\]([\s\S]*?)(?:\[|$)/);
    const dependencies: string[] = [];
    if (depsMatch && depsMatch[1]) {
      const lines = depsMatch[1].split("\n");
      for (const line of lines) {
        const clean = line.trim();
        if (clean && !clean.startsWith("#")) {
          const name = clean.split("=")[0]?.trim();
          if (name) dependencies.push(name.replace(/"/g, ""));
        }
      }
    }
    return {
      path,
      ecosystem: "cargo",
      dependencies,
      devDependencies: []
    };
  }

  return null;
}

function safeJson(content: string) {
  try {
    return JSON.parse(content);
  } catch {
    return {};
  }
}

function isDependencyManifest(path: string) {
  return /(^|\/)(package\.json|requirements\.txt|go\.mod|pom\.xml|Cargo\.toml)$/.test(path);
}

function extensionFor(path: string) {
  const match = path.match(/\.([a-zA-Z0-9]+)$/);
  return match?.[1]?.toLowerCase() ?? "";
}
