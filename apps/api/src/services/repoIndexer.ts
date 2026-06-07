import type { RepoAnalysis } from "@repo-doctor/shared";
import { db } from "../db.js";
import { logger } from "../logger.js";
import { generateAiReport } from "./ai.js";
import { analyzeRepository } from "./analyzer.js";
import { BackgroundJobQueue } from "./jobQueue.js";
import { ingestRepository, parseGitHubUrl } from "./repoIngestion.js";

export async function createRepositoryIndex(userId: string, url: string) {
  const { owner, repo } = parseGitHubUrl(url);
  const repository = await db.repository.upsert({
    where: {
      ownerId_url: {
        ownerId: userId,
        url
      }
    },
    update: {
      name: `${owner}/${repo}`
    },
    create: {
      ownerId: userId,
      url,
      name: `${owner}/${repo}`
    }
  });

  const job = await db.indexJob.create({
    data: {
      repositoryId: repository.id,
      status: "queued"
    }
  });

  indexQueue.enqueue(job.id, { repositoryId: repository.id, jobId: job.id, url });
  return { repository, job };
}

export const indexQueue = new BackgroundJobQueue<{ repositoryId: string; jobId: string; url: string }>("repo-index", async (payload) => {
  await runIndexingJob(payload.repositoryId, payload.jobId, payload.url);
});

export async function runIndexingJob(repositoryId: string, jobId: string, url: string) {
  try {
    await db.indexJob.update({ where: { id: jobId }, data: { status: "fetching" } });
    const model = await ingestRepository(url);

    await db.indexJob.update({ where: { id: jobId }, data: { status: "scoring" } });
    const deterministic = analyzeRepository(model);

    await db.indexJob.update({ where: { id: jobId }, data: { status: "summarizing" } });
    const aiReport = await generateAiReport(model, deterministic);

    await db.repoIndex.create({
      data: {
        repositoryId,
        commitSha: model.metadata.lastCommitSha ?? "unknown",
        normalizedModel: model as any,
        manifests: model.manifests as any,
        recentCommits: model.recentCommits as any
      }
    });

    const analysis = await db.analysis.create({
      data: {
        repositoryId,
        projectSummary: deterministic.projectSummary,
        stack: deterministic.stack as any,
        entryPoints: deterministic.entryPoints as any,
        readingOrder: deterministic.readingOrder as any,
        fragileModules: deterministic.fragileModules as any,
        debtScore: deterministic.debtScore,
        debtBand: deterministic.debtBand,
        readFirst: deterministic.readFirst as any,
        fixFirst: deterministic.fixFirst as any,
        aiExplanation: aiReport.explanation,
        architecture: deterministic.architecture as any
      }
    });

    await db.repository.update({
      where: { id: repositoryId },
      data: {
        defaultBranch: model.metadata.defaultBranch,
        lastCommit: model.metadata.lastCommitSha
      }
    });
    await db.indexJob.update({ where: { id: jobId }, data: { status: "ready" } });
    return toSharedAnalysis(analysis);
  } catch (error) {
    logger.error({ error, repositoryId, jobId }, "repository indexing failed");
    await db.indexJob.update({
      where: { id: jobId },
      data: { status: "failed", error: error instanceof Error ? error.message : "Unknown indexing error" }
    });
    throw error;
  }
}

export function toSharedAnalysis(analysis: {
  id: string;
  repositoryId: string;
  projectSummary: string;
  stack: unknown;
  entryPoints: unknown;
  readingOrder: unknown;
  fragileModules: unknown;
  debtScore: number;
  debtBand: string;
  readFirst: unknown;
  fixFirst: unknown;
  aiExplanation: string;
  architecture?: unknown;
  createdAt: Date;
}): RepoAnalysis {
  const defaultArchitecture = { summary: "", domains: [], dataFlow: [], startHere: [], avoidFirst: [], riskNarrative: "" };
  return {
    id: analysis.id,
    repositoryId: analysis.repositoryId,
    projectSummary: analysis.projectSummary,
    stack: analysis.stack as RepoAnalysis["stack"],
    entryPoints: analysis.entryPoints as string[],
    readingOrder: analysis.readingOrder as RepoAnalysis["readingOrder"],
    fragileModules: analysis.fragileModules as RepoAnalysis["fragileModules"],
    debtScore: analysis.debtScore,
    debtBand: analysis.debtBand as RepoAnalysis["debtBand"],
    readFirst: analysis.readFirst as RepoAnalysis["readFirst"],
    fixFirst: analysis.fixFirst as RepoAnalysis["fixFirst"],
    aiExplanation: analysis.aiExplanation,
    architecture: (analysis.architecture as RepoAnalysis["architecture"]) ?? defaultArchitecture,
    generatedAt: analysis.createdAt.toISOString()
  };
}
