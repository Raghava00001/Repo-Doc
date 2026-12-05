import { Router, type Request } from "express";
import { z } from "zod";
import type { FragileModule, NormalizedRepoModel } from "@repo-doctor/shared";
import { HttpError } from "../httpError.js";
import { db } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { toSharedAnalysis } from "../services/repoIndexer.js";
import { analyzeImpact } from "../services/impact.js";
import { getPreparedIndex } from "../services/graphCache.js";

export const analysisRouter = Router();
analysisRouter.use(requireAuth);

async function findOwnedAnalysis(req: Request<{ id: string }>) {
  const analysis = await db.analysis.findFirst({
    where: { id: req.params.id, repository: { ownerId: req.user!.id } }
  });
  if (!analysis) throw new HttpError(404, "Analysis not found");
  return analysis;
}

/**
 * The index the analysis was computed from, so impact and file views describe the same
 * snapshot as the analysis even after the repository is re-indexed. Analyses stored before
 * the link existed (and not backfilled) use the newest index no newer than themselves.
 */
async function loadIndex(analysis: { repositoryId: string; repoIndexId: string | null; createdAt: Date }) {
  const repoIndex = analysis.repoIndexId
    ? await db.repoIndex.findUnique({ where: { id: analysis.repoIndexId } })
    : await db.repoIndex.findFirst({
        where: { repositoryId: analysis.repositoryId, createdAt: { lte: analysis.createdAt } },
        orderBy: { createdAt: "desc" }
      });
  if (!repoIndex) throw new HttpError(404, "No indexed data found");
  return getPreparedIndex(repoIndex.id, () => repoIndex.normalizedModel as unknown as NormalizedRepoModel);
}

analysisRouter.get("/:id", async (req, res) => {
  const analysis = await findOwnedAnalysis(req);
  res.json({ analysis: toSharedAnalysis(analysis) });
});

analysisRouter.post("/:id/impact", async (req, res) => {
  const input = z.object({ filePath: z.string().min(1).max(1024) }).parse(req.body);
  const analysis = await findOwnedAnalysis(req);
  const index = await loadIndex(analysis);

  if (!index.filePaths.has(input.filePath)) throw new HttpError(404, "File is not part of this repository index");

  // Fragility was already computed when the analysis was stored; no need to re-run the analyzer.
  const fragileModules = analysis.fragileModules as unknown as FragileModule[];
  const impact = analyzeImpact(input.filePath, index.model, { fragileModules }, index.graph, index.signals);
  res.json({ impact, graphSource: index.graph.source });
});

analysisRouter.get("/:id/files", async (req, res) => {
  const analysis = await findOwnedAnalysis(req);
  const index = await loadIndex(analysis);
  res.json({
    files: index.model.files,
    manifests: index.model.manifests,
    truncated: index.model.truncated ?? false,
    // Parsed imports for the Dependency Paths view; null for pre-1.1 indexes.
    importGraph: index.model.importGraph ?? null
  });
});
