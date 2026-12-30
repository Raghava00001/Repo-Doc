import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../httpError.js";
import { cache } from "../cache.js";
import { db } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { createRepositoryIndex, latestAnalysisCacheKey, toSharedAnalysis } from "../services/repoIndexer.js";

export const repositoriesRouter = Router();
repositoriesRouter.use(requireAuth);

// Each index costs dozens of GitHub API calls; cap it per user.
const indexLimiter = rateLimit({ name: "index", windowMs: 60 * 60 * 1000, max: 30 });

repositoriesRouter.get("/", async (req, res) => {
  const repositories = await db.repository.findMany({
    where: { ownerId: req.user!.id },
    // Only what a list needs: a full analysis row can be large.
    include: {
      jobs: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, repositoryId: true, status: true, error: true, createdAt: true } },
      analyses: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, debtScore: true, debtBand: true, createdAt: true } }
    },
    orderBy: { updatedAt: "desc" }
  });
  res.json({ repositories });
});

repositoriesRouter.post("/", indexLimiter, async (req, res) => {
  const input = z.object({ url: z.string().url().max(500) }).parse(req.body);
  const result = await createRepositoryIndex(req.user!.id, input.url);
  res.status(202).json(result);
});

repositoriesRouter.get("/:id/latest-analysis", async (req, res) => {
  // The key is scoped to the user: a cache hit must never skip the ownership check.
  const cacheKey = latestAnalysisCacheKey(req.user!.id, req.params.id);
  const cached = await cache.get(cacheKey);
  if (cached) return res.json(cached);

  const analysis = await db.analysis.findFirst({
    where: { repositoryId: req.params.id, repository: { ownerId: req.user!.id } },
    orderBy: { createdAt: "desc" }
  });

  if (!analysis) throw new HttpError(404, "No analysis found");
  const payload = { analysis: toSharedAnalysis(analysis) };
  await cache.set(cacheKey, payload, 120);
  return res.json(payload);
});

repositoriesRouter.get("/:id/job", async (req, res) => {
  const job = await db.indexJob.findFirst({
    where: { repositoryId: req.params.id, repository: { ownerId: req.user!.id } },
    orderBy: { createdAt: "desc" }
  });

  if (!job) throw new HttpError(404, "No indexing job found");
  res.json({ job });
});
