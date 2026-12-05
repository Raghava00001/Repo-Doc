/**
 * Does the fragility score predict where bugs get fixed?
 *
 *   npm run bench:risk -w apps/api              # every repository in bench/repos.json
 *   npm run bench:risk -w apps/api -- ky click  # a subset
 *
 * For each benchmark repository this goes back one year from the pinned commit (the
 * "snapshot") and scores every source file exactly as the API does: the snapshot's code
 * and import graph, plus churn from the 30 commits before it. It then reads the following
 * year of history and counts, per file, the commits whose message says they fix a bug.
 *
 * Nothing after the snapshot is used to score, so this measures prediction, not fit.
 * Results go to bench/results/risk-validation.json and docs/RISK_VALIDATION.md.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { NormalizedRepoModel, RecentCommit, RepoFile } from "@repo-doctor/shared";
import { buildGraphFromSources, extensionFor, MAX_FILES, selectSourcePaths } from "../src/services/repoIngestion.js";
import { buildFileSignals, type FileSignal, RISK_WEIGHTS, riskForSignal } from "../src/services/risk.js";
import { extractTarGz } from "../src/services/tarball.js";

interface BenchRepo {
  name: string;
  repo: string;
  sha: string;
  language: string;
}

const here = dirname(fileURLToPath(import.meta.url));
const cacheDir = join(here, ".cache");
const historyDir = join(cacheDir, "history");
const DAY = 24 * 60 * 60 * 1000;
/** Commits the API reads for churn when it has a token. */
const CHURN_WINDOW = 30;
const OUTCOME_DAYS = 365;
/** Fewer bug-fixed files than this and a repository is reported but not judged. */
const MIN_FIXED_FILES = 5;
const TOP = 8;

/**
 * A commit counts as a bug fix when its subject says so ("fix", "bug", "regression",
 * "crash", "hotfix"), unless it is a docs/CI/test/style chore, a typo or a dependency bump.
 */
const FIX = /\b(fix(e[sd]|ing)?|bugs?|bugfix|regression|crash(es|ing)?|hotfix)\b/i;
const NOT_A_BUG = /^(docs?|chore|ci|test|tests|style|build)(\([^)]*\))?!?:|\btypos?\b|\b(bump|deps?|dependabot)\b/i;

export function isBugFix(subject: string): boolean {
  return FIX.test(subject) && !NOT_A_BUG.test(subject);
}

type Term = "churn" | "fanIn" | "size" | "untested";
/** Terms in the score now. */
const SCORED: Term[] = ["churn", "fanIn", "size"];
const TERMS: Term[] = [...SCORED, "untested"];
/** The term dropped after this check (it ranked files the wrong way): 18 points for no test. */
const DROPPED_UNTESTED_POINTS = 18;

function termPoints(file: FileSignal): Record<Term, number> {
  const w = RISK_WEIGHTS;
  return {
    churn: Math.min(w.churnCap, file.churn * w.churnPerCommit),
    fanIn: Math.min(w.fanInCap, file.imports * w.fanInPerDependent),
    size: Math.min(w.sizeCap, Math.floor(file.size / w.bytesPerPoint)),
    untested: file.hasTests ? 0 : DROPPED_UNTESTED_POINTS
  };
}

async function main() {
  const only = process.argv.slice(2);
  const repos: BenchRepo[] = JSON.parse(readFileSync(join(here, "repos.json"), "utf8"));
  mkdirSync(historyDir, { recursive: true });
  const results = [];
  for (const repo of repos.filter((r) => only.length === 0 || only.includes(r.name))) {
    process.stdout.write(`${repo.name} ... `);
    try {
      const result = await validate(repo);
      results.push(result);
      console.log(result.judged ? `AUC ${result.auc.score.toFixed(2)}, top ${TOP}: ${result.top.hits}/${result.top.size} fixed (base ${(result.baseRate * 100).toFixed(0)}%)` : `not judged (${result.fixedFiles} fixed files)`);
    } catch (error) {
      console.log(`skipped: ${error instanceof Error ? error.message : error}`);
    }
  }
  writeFileSync(join(here, "results", "risk-validation.json"), `${JSON.stringify(results, null, 2)}\n`);
  if (only.length === 0) writeFileSync(join(here, "..", "..", "..", "docs", "RISK_VALIDATION.md"), renderReport(results));
}

async function validate(repo: BenchRepo) {
  const gitDir = join(historyDir, `${repo.name}.git`);
  if (!existsSync(gitDir)) {
    execFileSync("git", ["clone", "--quiet", "--bare", "--filter=blob:none", `https://github.com/${repo.repo}.git`, gitDir], { stdio: "ignore" });
  }
  const git = (...args: string[]) => execFileSync("git", ["--git-dir", gitDir, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

  const pinnedAt = new Date(git("show", "-s", "--format=%cI", repo.sha).trim());
  const snapshotCutoff = new Date(pinnedAt.getTime() - OUTCOME_DAYS * DAY);
  const snapshot = git("rev-list", "-1", "--first-parent", `--before=${snapshotCutoff.toISOString()}`, repo.sha).trim();
  if (!snapshot) throw new Error("history is shorter than the outcome window");
  const snapshotAt = new Date(git("show", "-s", "--format=%cI", snapshot).trim());
  const outcomeEnd = new Date(snapshotAt.getTime() + OUTCOME_DAYS * DAY);

  // Score at the snapshot, with the API's own code.
  const archive = await download(repo.repo, repo.name, snapshot);
  const entries = extractTarGz(archive, { stripFirstSegment: true, include: () => true });
  const files: RepoFile[] = entries.map((entry) => ({ path: entry.path, size: entry.content.length, extension: extensionFor(entry.path) })).slice(0, MAX_FILES);
  const wanted = selectSourcePaths(files);
  const sources = new Map(entries.filter((entry) => wanted.has(entry.path)).map((entry) => [entry.path, entry.content.toString("utf8")]));
  const recentCommits: RecentCommit[] = parseLog(git("log", "--no-merges", `-n${CHURN_WINDOW}`, "--format=%x1e%H%x1f%cI%x1f%s", "--name-only", snapshot)).map((commit) => ({
    sha: commit.sha,
    message: commit.subject,
    author: "",
    committedAt: commit.date.toISOString(),
    filesChanged: commit.files
  }));
  const model: NormalizedRepoModel = {
    metadata: { owner: repo.repo.split("/")[0], name: repo.name, fullName: repo.repo, url: `https://github.com/${repo.repo}`, defaultBranch: "main", description: null, stars: 0, forks: 0, lastCommitSha: snapshot },
    files,
    manifests: [],
    recentCommits,
    importGraph: buildGraphFromSources(sources, files),
    truncated: false
  };
  const signals = buildFileSignals(model);

  // The following year: bug-fix commits per file.
  const future = parseLog(git("log", "--no-merges", "--format=%x1e%H%x1f%cI%x1f%s", "--name-only", `${snapshot}..${repo.sha}`)).filter((commit) => commit.date <= outcomeEnd);
  const fixes = new Map<string, number>();
  const changes = new Map<string, number>();
  let fixCommits = 0;
  for (const commit of future) {
    const fix = isBugFix(commit.subject);
    if (fix) fixCommits++;
    for (const path of commit.files) {
      changes.set(path, (changes.get(path) ?? 0) + 1);
      if (fix) fixes.set(path, (fixes.get(path) ?? 0) + 1);
    }
  }

  const rows = signals.map((signal) => ({ path: signal.path, score: riskForSignal(signal), terms: termPoints(signal), fixes: fixes.get(signal.path) ?? 0, changes: changes.get(signal.path) ?? 0 }));
  const fixed = rows.filter((row) => row.fixes > 0).length;
  const fixedFlags = rows.map((row) => row.fixes > 0);
  const ranked = [...rows].sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  const top = ranked.slice(0, TOP);

  const termAuc = Object.fromEntries(TERMS.map((term) => [term, auc(rows.map((row) => row.terms[term]), fixedFlags)])) as Record<Term, number>;
  // For a scored term: the score without it. For the dropped term: the score with it added back.
  const withoutAuc = Object.fromEntries(
    TERMS.map((term) => {
      const terms = SCORED.includes(term) ? SCORED.filter((t) => t !== term) : [...SCORED, term];
      return [term, auc(rows.map((row) => Math.min(100, terms.reduce((sum, t) => sum + row.terms[t], 0))), fixedFlags)];
    })
  ) as Record<Term, number>;

  return {
    name: repo.name,
    repo: repo.repo,
    language: repo.language,
    snapshot,
    snapshotDate: snapshotAt.toISOString().slice(0, 10),
    outcomeEnd: (outcomeEnd < pinnedAt ? outcomeEnd : pinnedAt).toISOString().slice(0, 10),
    files: rows.length,
    futureCommits: future.length,
    fixCommits,
    fixedFiles: fixed,
    baseRate: rows.length ? fixed / rows.length : 0,
    judged: fixed >= MIN_FIXED_FILES && fixed < rows.length,
    auc: { score: auc(rows.map((row) => row.score), fixedFlags), ...termAuc },
    aucWithout: withoutAuc,
    spearman: spearman(rows.map((row) => row.score), rows.map((row) => row.fixes)),
    top: { size: top.length, hits: top.filter((row) => row.fixes > 0).length, files: top.map((row) => ({ path: row.path, score: row.score, fixes: row.fixes })) }
  };
}

function parseLog(text: string) {
  return text
    .split("\x1e")
    .filter((chunk) => chunk.trim())
    .map((chunk) => {
      const [header, ...rest] = chunk.split("\n");
      const [sha, date, subject] = header.split("\x1f");
      return { sha, date: new Date(date), subject: subject ?? "", files: rest.map((line) => line.trim()).filter(Boolean) };
    });
}

async function download(repo: string, name: string, sha: string): Promise<Buffer> {
  const file = join(cacheDir, `${name}-${sha.slice(0, 12)}.tgz`);
  if (!existsSync(file)) {
    const response = await fetch(`https://codeload.github.com/${repo}/tar.gz/${sha}`);
    if (!response.ok) throw new Error(`${repo}@${sha}: download failed (${response.status})`);
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  }
  return readFileSync(file);
}

/** Area under the ROC curve: the chance a fixed file outscores an unfixed one (ties count half). */
export function auc(scores: number[], positive: boolean[]): number {
  const ranks = averageRanks(scores);
  let positives = 0;
  let rankSum = 0;
  positive.forEach((flag, i) => {
    if (flag) {
      positives++;
      rankSum += ranks[i];
    }
  });
  const negatives = scores.length - positives;
  if (!positives || !negatives) return Number.NaN;
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}

export function spearman(a: number[], b: number[]): number {
  const ra = averageRanks(a);
  const rb = averageRanks(b);
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const ma = mean(ra);
  const mb = mean(rb);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < ra.length; i++) {
    num += (ra[i] - ma) * (rb[i] - mb);
    da += (ra[i] - ma) ** 2;
    db += (rb[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : Number.NaN;
}

function averageRanks(values: number[]): number[] {
  const order = values.map((value, i) => ({ value, i })).sort((x, y) => x.value - y.value);
  const ranks = new Array<number>(values.length);
  for (let start = 0; start < order.length; ) {
    let end = start;
    while (end + 1 < order.length && order[end + 1].value === order[start].value) end++;
    const rank = (start + end) / 2 + 1;
    for (let k = start; k <= end; k++) ranks[order[k].i] = rank;
    start = end + 1;
  }
  return ranks;
}

type Result = Awaited<ReturnType<typeof validate>>;

function renderReport(results: Result[]): string {
  const judged = results.filter((r) => r.judged);
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const f2 = (x: number) => (Number.isNaN(x) ? "-" : x.toFixed(2));
  const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
  const topHits = judged.reduce((n, r) => n + r.top.hits, 0);
  const topSize = judged.reduce((n, r) => n + r.top.size, 0);
  const topRate = topHits / topSize;
  const baseRate = mean(judged.map((r) => r.baseRate));
  const meanAuc = (pick: (r: Result) => number) => mean(judged.map(pick).filter((x) => !Number.isNaN(x)));
  const beats = judged.filter((r) => r.auc.score > 0.5).length;

  const lines = [
    "# Does the fragility score predict bugs?",
    "",
    "<!-- Generated by `npm run bench:risk -w apps/api`. Do not edit by hand. -->",
    "",
    "The fragility score ([METHODOLOGY.md](METHODOLOGY.md#3-fragility-fragile-modules-technical-debt)) was",
    "written by hand. This checks it against what happened next in real repositories.",
    "",
    "**Method.** For each benchmark repository, go back one year from the pinned commit. Score every",
    "source file with the API's own code, using only what existed then: the code, its import graph and",
    `churn over the ${CHURN_WINDOW} commits before. Then read the next ${OUTCOME_DAYS} days of history and mark the files`,
    "that a bug-fix commit touched (subject says fix, bug, regression, crash or hotfix; docs, CI, test,",
    "typo and dependency-bump commits excluded). Nothing after the snapshot is used for scoring.",
    "",
    "**AUC** is the chance that a file which later got a bug fix scored higher than one that did not:",
    "0.5 is a coin flip, 1.0 is perfect.",
    "",
    "## Summary",
    "",
    `- Judged on ${judged.length} repositories (${results.length - judged.length} had fewer than ${MIN_FIXED_FILES} bug-fixed files and are listed but not judged).`,
    `- **Mean AUC ${f2(meanAuc((r) => r.auc.score))}**; the score beat a coin flip in ${beats} of ${judged.length}.`,
    `- **Top ${TOP} files:** ${topHits} of ${topSize} (${pct(topRate)}) got a bug fix in the next year, against ${pct(baseRate)} of all files (${(topRate / baseRate).toFixed(1)}x).`,
    "",
    "## Which terms carry the signal",
    "",
    "Each term on its own, and the score with that term removed (mean AUC over judged repositories).",
    `The score used to give ${DROPPED_UNTESTED_POINTS} points to a file no test covers. That term ranked files the wrong way, so it`,
    "was dropped; its row shows the score with it added back.",
    "",
    "| Term | Alone | Score without it |",
    "|---|---|---|",
    ...SCORED.map((term) => `| ${{ churn: "Recent churn", fanIn: "Fan-in", size: "Size", untested: "" }[term]} | ${f2(meanAuc((r) => r.auc[term]))} | ${f2(meanAuc((r) => r.aucWithout[term]))} |`),
    `| **Score** | **${f2(meanAuc((r) => r.auc.score))}** | |`,
    `| No tests (dropped) | ${f2(meanAuc((r) => r.auc.untested))} | with it added back: ${f2(meanAuc((r) => r.aucWithout.untested))} |`,
    "",
    "## Per repository",
    "",
    "| Repository | Snapshot | Files | Bug-fix commits | Files fixed | AUC | Spearman | Top 8 fixed |",
    "|---|---|---|---|---|---|---|---|",
    ...results.map(
      (r) =>
        `| [${r.repo}](https://github.com/${r.repo}/tree/${r.snapshot}) | ${r.snapshotDate} | ${r.files} | ${r.fixCommits} | ${r.fixedFiles} (${pct(r.baseRate)}) | ${r.judged ? f2(r.auc.score) : "not judged"} | ${r.judged ? f2(r.spearman) : "-"} | ${r.judged ? `${r.top.hits}/${r.top.size}` : "-"} |`
    ),
    "",
    "## Limits",
    "",
    "- Bug fixes are found from commit subjects. Fixes described another way are missed, and some",
    "  \"fix\" commits are not bug fixes.",
    "- A file renamed after the snapshot loses its later fixes.",
    "- Churn uses commits without merges; the API reads the same 30 commits from the GitHub API.",
    "- A file touched by many commits is likely to be touched by a fix too. A high AUC shows the score",
    "  ranks where fixes land, not that the listed causes produce the bugs.",
    "- Larger files have more code in which bugs can be found and fixed. That size alone ranks files about",
    "  as well as any metric is a known result in defect-prediction research, so compare the score with",
    "  the size row above, not with a coin flip alone.",
    "- These are popular, well-maintained libraries; results on other code may differ.",
    ""
  ];
  return lines.join("\n");
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
