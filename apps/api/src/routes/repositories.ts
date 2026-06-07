import { Router } from "express";
import { z } from "zod";
import { cache } from "../cache.js";
import { db } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { createRepositoryIndex, toSharedAnalysis } from "../services/repoIndexer.js";

export const repositoriesRouter = Router();
repositoriesRouter.use(requireAuth);

repositoriesRouter.get("/", async (req, res) => {
  const repositories = await db.repository.findMany({
    where: { ownerId: req.user!.id },
    include: { jobs: { orderBy: { createdAt: "desc" }, take: 1 }, analyses: { orderBy: { createdAt: "desc" }, take: 1 } },
    orderBy: { updatedAt: "desc" }
  });
  res.json({ repositories });
});

repositoriesRouter.post("/", async (req, res) => {
  const input = z.object({ url: z.string().url() }).parse(req.body);
  const result = await createRepositoryIndex(req.user!.id, input.url);
  res.status(202).json(result);
});

repositoriesRouter.get("/:id/latest-analysis", async (req, res) => {
  const cacheKey = `analysis:${req.params.id}`;
  const cached = await cache.get(cacheKey);
  if (cached) return res.json(cached);

  const analysis = await db.analysis.findFirst({
    where: { repositoryId: req.params.id, repository: { ownerId: req.user!.id } },
    orderBy: { createdAt: "desc" }
  });

  if (!analysis) return res.status(404).json({ error: "No analysis found" });
  const payload = { analysis: toSharedAnalysis(analysis) };
  await cache.set(cacheKey, payload, 120);
  return res.json(payload);
});

repositoriesRouter.get("/:id/job", async (req, res) => {
  const job = await db.indexJob.findFirst({
    where: { repositoryId: req.params.id, repository: { ownerId: req.user!.id } },
    orderBy: { createdAt: "desc" }
  });

  if (!job) return res.status(404).json({ error: "No indexing job found" });
  return res.json({ job });
});
