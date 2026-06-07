import { Buffer } from "node:buffer";
import { Octokit } from "@octokit/rest";
import type { DependencyManifest, NormalizedRepoModel, RecentCommit, RepoFile, RepoMetadata } from "@repo-doctor/shared";
import { env } from "../config/env.js";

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

export function parseGitHubUrl(url: string) {
  const match = url.match(/github\.com\/([^/]+)\/([^/#?]+)/i);
  if (!match) throw new Error("Repository URL must be a GitHub repository URL");
  return { owner: match[1], repo: match[2].replace(/\.git$/, "") };
}

export async function ingestRepository(url: string): Promise<NormalizedRepoModel> {
  const { owner, repo } = parseGitHubUrl(url);
  const repository = await withRetry(() => octokit.repos.get({ owner, repo }));
  const defaultBranch = repository.data.default_branch;
  const branch = await withRetry(() => octokit.repos.getBranch({ owner, repo, branch: defaultBranch }));
  const tree = await withRetry(() => octokit.git.getTree({ owner, repo, tree_sha: branch.data.commit.sha, recursive: "true" }));
  const files = tree.data.tree
    .filter((item) => item.type === "blob" && item.path)
    .map<RepoFile>((item) => ({
      path: item.path as string,
      size: item.size ?? 0,
      extension: extensionFor(item.path as string)
    }))
    .slice(0, 1000);

  const commits = await fetchRecentCommits(owner, repo);
  const manifests = await fetchDependencyManifests(owner, repo, files);
  const metadata: RepoMetadata = {
    owner,
    name: repo,
    fullName: `${owner}/${repo}`,
    url: repository.data.html_url,
    defaultBranch,
    description: repository.data.description,
    stars: repository.data.stargazers_count,
    forks: repository.data.forks_count,
    lastCommitSha: commits[0]?.sha ?? branch.data.commit.sha
  };

  return { metadata, files, manifests, recentCommits: commits };
}

async function fetchRecentCommits(owner: string, repo: string): Promise<RecentCommit[]> {
  const commits = await withRetry(() => octokit.repos.listCommits({ owner, repo, per_page: 10 }));
  const detailed = await Promise.all(
    commits.data.slice(0, 5).map(async (commit) => {
      const details = await withRetry(() => octokit.repos.getCommit({ owner, repo, ref: commit.sha }));
      return {
        sha: commit.sha,
        message: commit.commit.message.split("\n")[0] ?? "Commit",
        author: commit.commit.author?.name ?? "Unknown",
        committedAt: commit.commit.author?.date ?? new Date().toISOString(),
        filesChanged: details.data.files?.map((file) => file.filename).slice(0, 30) ?? []
      };
    })
  );
  return detailed;
}

async function fetchDependencyManifests(owner: string, repo: string, files: RepoFile[]): Promise<DependencyManifest[]> {
  const manifestFiles = files.filter((file) => isDependencyManifest(file.path)).slice(0, 20);
  const manifests = await Promise.all(
    manifestFiles.map(async (file) => {
      const content = await fetchTextFile(owner, repo, file.path);
      return parseManifest(file.path, content);
    })
  );
  return manifests.filter(Boolean) as DependencyManifest[];
}

async function fetchTextFile(owner: string, repo: string, path: string) {
  const response = await withRetry(() => octokit.repos.getContent({ owner, repo, path }));
  if (Array.isArray(response.data) || response.data.type !== "file") return "";
  return Buffer.from(response.data.content, "base64").toString("utf8");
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
