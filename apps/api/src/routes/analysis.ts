import { Router } from "express";
import { z } from "zod";
import { db } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { toSharedAnalysis } from "../services/repoIndexer.js";
import { analyzeRepository } from "../services/analyzer.js";
import { buildDependencyGraph, analyzeImpact } from "../services/impact.js";
import type { NormalizedRepoModel } from "@repo-doctor/shared";

export const analysisRouter = Router();
analysisRouter.use(requireAuth);

analysisRouter.get("/:id", async (req, res) => {
  const analysis = await db.analysis.findFirst({
    where: { id: req.params.id, repository: { ownerId: req.user!.id } }
  });
  if (!analysis) return res.status(404).json({ error: "Analysis not found" });
  return res.json({ analysis: toSharedAnalysis(analysis) });
});

analysisRouter.post("/:id/impact", async (req, res) => {
  const input = z.object({ filePath: z.string().min(1) }).parse(req.body);

  // Get the analysis
  const analysis = await db.analysis.findFirst({
    where: { id: req.params.id, repository: { ownerId: req.user!.id } }
  });
  if (!analysis) return res.status(404).json({ error: "Analysis not found" });

  // Get the cached normalized model
  const repoIndex = await db.repoIndex.findFirst({
    where: { repositoryId: analysis.repositoryId },
    orderBy: { createdAt: "desc" }
  });
  if (!repoIndex) return res.status(404).json({ error: "No indexed data found" });

  const model = repoIndex.normalizedModel as unknown as NormalizedRepoModel;
  const deterministicAnalysis = analyzeRepository(model);
  const graph = buildDependencyGraph(model);
  const impact = analyzeImpact(input.filePath, model, deterministicAnalysis, graph);

  return res.json({ impact });
});

analysisRouter.get("/:id/files", async (req, res) => {
  const analysis = await db.analysis.findFirst({
    where: { id: req.params.id, repository: { ownerId: req.user!.id } }
  });
  if (!analysis) return res.status(404).json({ error: "Analysis not found" });

  const repoIndex = await db.repoIndex.findFirst({
    where: { repositoryId: analysis.repositoryId },
    orderBy: { createdAt: "desc" }
  });
  if (!repoIndex) return res.status(404).json({ error: "No indexed data found" });

  const model = repoIndex.normalizedModel as unknown as NormalizedRepoModel;
  return res.json({
    files: model.files,
    manifests: model.manifests
  });
});


