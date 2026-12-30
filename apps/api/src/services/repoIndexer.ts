import type { Prisma } from "@prisma/client";
import type { RepoAnalysis } from "@repo-doctor/shared";
import { cache } from "../cache.js";
import { db } from "../db.js";
import { logger } from "../logger.js";
import { generateAiReport } from "./ai.js";
import { analyzeRepository } from "./analyzer.js";
import { decryptSecret } from "../crypto.js";
import { JobWorker, type ClaimedJob } from "./jobQueue.js";
import { assertRepositoryAccess, ingestRepository, parseGitHubUrl } from "./repoIngestion.js";

/** The user's own GitHub token, if they saved one. */
async function githubTokenFor(userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { githubTokenEnc: true } });
  return user?.githubTokenEnc ? decryptSecret(user.githubTokenEnc) : null;
}

export async function createRepositoryIndex(userId: string, url: string) {
  const { owner, repo } = parseGitHubUrl(url);
  // Fail fast (404/403) before queuing work the user isn't allowed to do.
  await assertRepositoryAccess(url, { userToken: await githubTokenFor(userId) });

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

  // Re-submitting a repo that is already being indexed returns the running job.
  const activeJob = await db.indexJob.findFirst({
    where: { repositoryId: repository.id, status: { in: [...ACTIVE_STATUSES] } },
    orderBy: { createdAt: "desc" }
  });
  if (activeJob) return { repository, job: activeJob };

  const job = await db.indexJob.create({
    data: {
      repositoryId: repository.id,
      status: "queued"
    }
  });

  indexWorker.kick();
  return { repository, job };
}

const ACTIVE_STATUSES = ["queued", "fetching", "modeling", "scoring", "summarizing"] as const;

export function latestAnalysisCacheKey(userId: string, repositoryId: string) {
  return `analysis:${userId}:${repositoryId}`;
}

export const indexWorker = new JobWorker(async (job: ClaimedJob) => {
  const repository = await db.repository.findUniqueOrThrow({ where: { id: job.repositoryId } });
  await runIndexingJob(repository.id, job.id, repository.url, repository.ownerId);
});

export async function runIndexingJob(repositoryId: string, jobId: string, url: string, ownerId: string) {
  try {
    await db.indexJob.update({ where: { id: jobId }, data: { status: "fetching" } });
    const model = await ingestRepository(url, { userToken: await githubTokenFor(ownerId) }, async () => {
      await db.indexJob.update({ where: { id: jobId }, data: { status: "modeling" } });
    });

    await db.indexJob.update({ where: { id: jobId }, data: { status: "scoring" } });
    const deterministic = analyzeRepository(model);

    await db.indexJob.update({ where: { id: jobId }, data: { status: "summarizing" } });
    const aiReport = await generateAiReport(model, deterministic);

    // One transaction: a reader never sees an analysis without its index, or a job marked
    // ready whose results were only half written.
    const { analysis, repository } = await db.$transaction(
      async (tx) => {
        const repoIndex = await tx.repoIndex.create({
          data: {
            repositoryId,
            commitSha: model.metadata.lastCommitSha ?? "unknown",
            normalizedModel: toJson(model),
            manifests: toJson(model.manifests),
            recentCommits: toJson(model.recentCommits)
          }
        });

        const analysis = await tx.analysis.create({
          data: {
            repositoryId,
            repoIndexId: repoIndex.id,
            projectSummary: deterministic.projectSummary,
            stack: toJson(deterministic.stack),
            entryPoints: toJson(deterministic.entryPoints),
            readingOrder: toJson(deterministic.readingOrder),
            fragileModules: toJson(deterministic.fragileModules),
            debtScore: deterministic.debtScore,
            debtBand: deterministic.debtBand,
            readFirst: toJson(deterministic.readFirst),
            fixFirst: toJson(deterministic.fixFirst),
            aiExplanation: aiReport.explanation,
            architecture: toJson(deterministic.architecture)
          }
        });

        const repository = await tx.repository.update({
          where: { id: repositoryId },
          data: {
            defaultBranch: model.metadata.defaultBranch,
            lastCommit: model.metadata.lastCommitSha
          }
        });
        await tx.indexJob.update({ where: { id: jobId }, data: { status: "ready" } });
        return { analysis, repository };
      },
      // The index row carries the whole repository model; give large ones time to write.
      { timeout: 30_000 }
    );
    await cache.del(latestAnalysisCacheKey(repository.ownerId, repositoryId));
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

/** A value for a Prisma Json column: the JSON round trip drops undefined fields, as the column would. */
function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
