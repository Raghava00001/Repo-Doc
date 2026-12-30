import { Buffer } from "node:buffer";
import { Octokit } from "@octokit/rest";
import type { DependencyManifest, NormalizedRepoModel, RecentCommit, RepoFile, RepoMetadata } from "@repo-doctor/shared";
import { env } from "../config/env.js";
import { logger } from "../logger.js";
import { buildImportGraph, isParseableSource } from "./importGraph.js";
import { extractTarGzAsync } from "./tarball.js";
import { HttpError } from "../httpError.js";

export interface GitHubAccess {
  /** The requesting user's own token. When absent the server token is used, for public repos only. */
  userToken?: string | null;
}

function githubClient(access: GitHubAccess) {
  return new Octokit({ auth: access.userToken || env.GITHUB_TOKEN || undefined, request: { timeout: 60_000 } });
}

/**
 * Look the repository up with the caller's credentials and enforce the access rule:
 * the shared server token may only ever read public repositories. Private repos need the
 * user's own token, so one user can never index another's private code through the server.
 */
export async function assertRepositoryAccess(url: string, access: GitHubAccess) {
  const { owner, repo } = parseGitHubUrl(url);
  try {
    const response = await withRetry(() => githubClient(access).repos.get({ owner, repo }));
    if (response.data.private && !access.userToken) {
      throw new HttpError(403, "This is a private repository. Choose \"Add GitHub token\" at the top of the page to index it with your own token.");
    }
    return response.data;
  } catch (error: unknown) {
    if (error instanceof HttpError) throw error;
    const { status } = asGitHubError(error);
    if (status === 404) {
      throw new HttpError(404, access.userToken
        ? "Repository not found, or your GitHub token cannot access it."
        : "Repository not found. If it is private, choose \"Add GitHub token\" at the top of the page and save a token that can read it.");
    }
    if (status === 401) throw new HttpError(400, "GitHub rejected your saved token. Choose \"Replace GitHub token\" at the top of the page to update it.");
    if (!status || status >= 500) throw new HttpError(502, "Could not reach GitHub. Try again in a moment.");
    throw error;
  }
}

/** Longest wait for a rate limit to reset; past this, telling the user beats retrying. */
const MAX_RATE_LIMIT_WAIT_MS = 15_000;

async function withRetry<T>(fn: () => Promise<T>, retries = 3, delayMs = 500): Promise<T> {
  try {
    return await fn();
  } catch (caught: unknown) {
    const error = asGitHubError(caught);
    const isRateLimit = error.status === 429 || error.status === 403 && (
      error.headers?.["x-ratelimit-remaining"] === "0" ||
      String(error.message).toLowerCase().includes("rate limit")
    );
    const isServerError = !error.status || error.status >= 500;
    const resetMs = Number(error.headers?.["x-ratelimit-reset"] ?? 0) * 1000 - Date.now();
    if (isRateLimit && (retries === 0 || resetMs > MAX_RATE_LIMIT_WAIT_MS)) throw rateLimitError(resetMs);

    if ((isRateLimit || isServerError) && retries > 0) {
      let sleepTime = delayMs;
      if (isRateLimit) sleepTime = Math.max(resetMs, delayMs);
      // Cap sleep time at 5 seconds for responsive local checks
      sleepTime = Math.min(sleepTime, 5000);
      
      await new Promise((resolve) => setTimeout(resolve, sleepTime));
      return withRetry(fn, retries - 1, delayMs * 2);
    }
    throw caught;
  }
}

function rateLimitError(resetMs: number) {
  const minutes = Math.ceil(resetMs / 60_000);
  const when = minutes > 0 ? `in about ${minutes} minute${minutes === 1 ? "" : "s"}` : "in a few minutes";
  return new HttpError(429, `GitHub's rate limit was reached. Try again ${when}, or add your own GitHub token for a higher limit.`);
}

/** The fields Octokit's request errors carry; anything else reads as having none. */
function asGitHubError(error: unknown): { status?: number; message?: string; headers?: Record<string, string | undefined> } {
  return typeof error === "object" && error !== null ? (error as { status?: number; message?: string; headers?: Record<string, string | undefined> }) : {};
}

export const MAX_FILES = 5000;
const MAX_REPO_SIZE_KB = 100_000; // skip source download above ~100 MB
const MAX_SOURCE_FILE_BYTES = 256 * 1024;
const MAX_SOURCE_FILES = 4000;

export function parseGitHubUrl(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new HttpError(400, "Repository URL must be a GitHub repository URL");
  }
  const [owner, repo] = parsed.pathname.split("/").filter(Boolean);
  const host = parsed.hostname.toLowerCase();
  if ((host !== "github.com" && host !== "www.github.com") || !owner || !repo) {
    throw new HttpError(400, "Repository URL must be a GitHub repository URL");
  }
  if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) {
    throw new HttpError(400, "Repository URL contains an invalid owner or repository name");
  }
  return { owner, repo: repo.replace(/\.git$/, "") };
}

/** `onModeling` runs once the downloads are done and the import graph is about to be built. */
export async function ingestRepository(url: string, access: GitHubAccess = {}, onModeling?: () => Promise<void>): Promise<NormalizedRepoModel> {
  const { owner, repo } = parseGitHubUrl(url);
  const octokit = githubClient(access);
  // Re-checked here as well as at submit time: visibility can change while a job waits.
  const repositoryData = await assertRepositoryAccess(url, access);
  const repository = { data: repositoryData };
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

  const sources = await fetchSources(octokit, owner, repo, headSha, repository.data.size, files);
  const commits = await fetchRecentCommits(octokit, owner, repo, Boolean(access.userToken || env.GITHUB_TOKEN));
  const manifests = await fetchDependencyManifests(octokit, owner, repo, files, sources);
  await onModeling?.();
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
async function fetchSources(octokit: Octokit, owner: string, repo: string, ref: string, repoSizeKb: number, files: RepoFile[]) {
  if (repoSizeKb > MAX_REPO_SIZE_KB) {
    logger.warn({ owner, repo, repoSizeKb }, "repository too large for source download; using heuristic graph");
    return null;
  }

  const wanted = selectSourcePaths(files);

  try {
    const response = await withRetry(() => octokit.repos.downloadTarballArchive({ owner, repo, ref }));
    const archive = Buffer.from(response.data as ArrayBuffer);
    const entries = await extractTarGzAsync(archive, { stripFirstSegment: true, include: (path) => wanted.has(path) });
    return new Map(entries.map((entry) => [entry.path, entry.content.toString("utf8")]));
  } catch (error) {
    logger.warn({ owner, repo, error: error instanceof Error ? error.message : error }, "source download failed; using heuristic graph");
    return null;
  }
}

/** The files whose text is kept from the tarball: manifests, resolver configs and parseable sources. */
export function selectSourcePaths(files: RepoFile[]): Set<string> {
  return new Set(
    files
      .filter((file) => isDependencyManifest(file.path) || isResolverConfig(file.path) || (isParseableSource(file.path) && file.size <= MAX_SOURCE_FILE_BYTES))
      .slice(0, MAX_SOURCE_FILES)
      .map((file) => file.path)
  );
}

/**
 * tsconfig/jsconfig files, plus JSON files in a shared-config folder (packages/tsconfig/base.json,
 * packages/typescript-config/nextjs.json, tooling/typescript/base.json) that other configs reach
 * through `extends`.
 */
export function isResolverConfig(path: string) {
  if (/(^|\/)node_modules\//.test(path) || !path.endsWith(".json") || path.endsWith("/package.json") || path === "package.json") return false;
  return /(^|\/)(tsconfig[\w.-]*|jsconfig)\.json$/.test(path) || /(^|\/)(typescript|[\w.@-]*(tsconfig|typescript-config|ts-config)[\w.-]*)\/[^/]+\.json$/i.test(path);
}

export function buildGraphFromSources(sources: Map<string, string>, files: RepoFile[]) {
  const code = new Map<string, string>();
  const goMods = new Map<string, string>();
  const tsConfigs = new Map<string, string>();
  const packageJsons = new Map<string, string>();
  const cargoTomls = new Map<string, string>();
  for (const [path, content] of sources) {
    const name = path.split("/").pop();
    if (name === "go.mod") goMods.set(path, content);
    else if (name === "Cargo.toml") cargoTomls.set(path, content);
    else if (name === "package.json") packageJsons.set(path, content);
    else if (isResolverConfig(path)) tsConfigs.set(path, content);
    else if (isParseableSource(path)) code.set(path, content);
  }
  return buildImportGraph(code, files.map((file) => file.path), { goMods, tsConfigs, packageJsons, cargoTomls });
}

async function fetchRecentCommits(octokit: Octokit, owner: string, repo: string, authenticated: boolean): Promise<RecentCommit[]> {
  // Each commit's file list costs one API call; authenticated tokens can afford more history.
  const depth = authenticated ? 30 : 8;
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
  octokit: Octokit,
  owner: string,
  repo: string,
  files: RepoFile[],
  sources: Map<string, string> | null
): Promise<DependencyManifest[]> {
  const manifestFiles = files.filter((file) => isDependencyManifest(file.path)).slice(0, 40);
  const manifests = await mapWithConcurrency(manifestFiles, 5, async (file) => {
    const content = sources?.get(file.path) ?? (await fetchTextFile(octokit, owner, repo, file.path));
    return parseManifest(file.path, content);
  });
  return manifests.filter(Boolean) as DependencyManifest[];
}

async function fetchTextFile(octokit: Octokit, owner: string, repo: string, path: string) {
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
  const manifest = parseManifestDependencies(path, content);
  if (!manifest) return null;
  const declaredEntries = declaredEntriesFor(path, content);
  return declaredEntries.length ? { ...manifest, declaredEntries } : manifest;
}

function parseManifestDependencies(path: string, content: string): DependencyManifest | null {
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
        .map(pythonRequirementName)
        .filter((name) => name !== null),
      devDependencies: []
    };
  }

  if (path.endsWith("pyproject.toml")) {
    return { path, ecosystem: "python", dependencies: parsePyprojectDependencies(content), devDependencies: [] };
  }

  if (path.endsWith("go.mod")) {
    return {
      path,
      ecosystem: "go",
      // One per line, inside a require block or as "require path version". A major-version
      // suffix (fiber/v2) names the same project.
      dependencies: [...content.matchAll(/^\s*(?:require\s+)?([a-zA-Z0-9_.\-/]+)\s+v\d/mg)].map((match) => match[1].replace(/\/v\d+$/, "")),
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
    // Up to the next [section] header, which starts a line; a "[" within a line is a feature list.
    const section = content.match(/^\s*\[dependencies\]([\s\S]*?)(?=^\s*\[[\w[]|(?![\s\S]))/m)?.[1] ?? "";
    // "serde = ..." and "serde.workspace = true"
    const inline = [...section.matchAll(/^\s*"?([\w-]+)"?(?:\.\w+)?\s*=/gm)].map((match) => match[1]);
    // "[dependencies.serde]" gives one dependency its own section.
    const tables = [...content.matchAll(/^\s*\[dependencies\.([\w-]+)\]/gm)].map((match) => match[1]);
    const dependencies = unique([...inline, ...tables]);
    return {
      path,
      ecosystem: "cargo",
      dependencies,
      devDependencies: []
    };
  }

  return null;
}

/** "Django[argon2]>=4 ; python_version > '3'" -> "django"; null for comments and options such as "-r base.txt". */
function pythonRequirementName(requirement: string): string | null {
  return requirement.match(/^\s*([A-Za-z0-9][A-Za-z0-9_.-]*)/)?.[1].toLowerCase() ?? null;
}

/** PEP 621 `dependencies = [...]` and Poetry `[tool.poetry.dependencies]`. */
function parsePyprojectDependencies(content: string): string[] {
  const names = new Set<string>();
  // Skip over quoted items and comments, so the "]" of an extra ("uvicorn[standard]") does not end the list.
  const pep621 = content.match(/^\s*dependencies\s*=\s*\[((?:"[^"]*"|'[^']*'|#[^\n]*|[^\]"'#])*)\]/m);
  if (pep621) {
    // Read each whole quoted requirement, so quotes inside an environment marker are not mistaken for packages.
    for (const item of pep621[1].matchAll(/"([^"]*)"|'([^']*)'/g)) {
      const name = pythonRequirementName(item[1] ?? item[2]);
      if (name) names.add(name);
    }
  }
  const poetry = content.match(/\[tool\.poetry\.dependencies\]([\s\S]*?)(?:\n\[|$)/);
  if (poetry) {
    for (const line of poetry[1].split("\n")) {
      const name = line.match(/^\s*([A-Za-z0-9_.-]+)\s*=/)?.[1];
      if (name && name.toLowerCase() !== "python") names.add(name.toLowerCase());
    }
  }
  return [...names];
}

function safeJson(content: string) {
  try {
    return JSON.parse(content);
  } catch {
    return {};
  }
}

export function isDependencyManifest(path: string) {
  return /(^|\/)(package\.json|requirements\.txt|pyproject\.toml|go\.mod|pom\.xml|Cargo\.toml)$/.test(path) && !/(^|\/)node_modules\//.test(path);
}

export function extensionFor(path: string) {
  const match = path.match(/\.([a-zA-Z0-9]+)$/);
  return match?.[1]?.toLowerCase() ?? "";
}

/**
 * Entry points a manifest declares, as repo-relative path stems (extensions and build
 * folders are resolved by the analyzer against the real file list).
 */
export function declaredEntriesFor(path: string, content: string): string[] {
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const inDir = (rel: string) => {
    const clean = rel.replace(/^\.\//, "").replace(/\/$/, "");
    return dir ? `${dir}/${clean}` : clean;
  };

  if (path.endsWith("package.json")) {
    const pkg = safeJson(content) as { main?: unknown; module?: unknown; source?: unknown; bin?: unknown; exports?: unknown };
    const exportsField = pkg.exports;
    const isSubpathMap = exportsField !== null && typeof exportsField === "object" && !Array.isArray(exportsField) && Object.keys(exportsField).some((key) => key.startsWith("."));
    const exportRoot = isSubpathMap ? (exportsField as Record<string, unknown>)["."] : exportsField;
    const values = [pkg.source, ...leaves(exportRoot), pkg.module, pkg.main, ...leaves(pkg.bin)];
    return unique(values.filter((value): value is string => typeof value === "string" && !value.endsWith(".json")).map(inDir));
  }

  if (path.endsWith("pyproject.toml")) {
    // [project.scripts] / [tool.poetry.scripts]: name = "package.module:function"
    const entries: string[] = [];
    for (const section of content.matchAll(/^\[(?:project|tool\.poetry)\.(?:scripts|gui-scripts)\]([\s\S]*?)(?=^\[|(?![\s\S]))/gm)) {
      for (const match of section[1].matchAll(/^\s*[\w.-]+\s*=\s*["']([\w.]+)(?::[\w.]+)?["']/gm)) entries.push(inDir(match[1].replace(/\./g, "/")));
    }
    return unique(entries);
  }

  if (path.endsWith("Cargo.toml")) {
    const bins = [...content.matchAll(/\[\[bin\]\][^[]*?\bpath\s*=\s*"([^"]+)"/g)].map((match) => inDir(match[1]));
    return unique([...bins, inDir("src/main.rs"), inDir("src/lib.rs")]);
  }

  if (path.endsWith("go.mod")) {
    // A Go library's API lives in the module's root package; by convention its main file
    // is named after the module's last path segment (cobra.go, gin.go).
    const module = content.match(/^module\s+(\S+)/m)?.[1];
    const name = module?.split("/").filter((segment) => !/^v\d+$/.test(segment)).pop();
    return name ? [inDir(`${name}.go`)] : [];
  }

  return [];
}

function leaves(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(leaves);
  if (value && typeof value === "object") return Object.values(value).flatMap(leaves);
  return [];
}

function unique(values: string[]) {
  return [...new Set(values)];
}
