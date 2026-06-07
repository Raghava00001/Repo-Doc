import express from "express";
import cors from "cors";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { env } from "./config/env.js";
import { analysisRouter } from "./routes/analysis.js";
import { authRouter } from "./routes/auth.js";
import { repositoriesRouter } from "./routes/repositories.js";
import { logger } from "./logger.js";

import { db } from "./db.js";
import { cache } from "./cache.js";

const app = express();

app.use(helmet());
app.use(pinoHttp({ logger }));
app.use(cors({ origin: env.WEB_ORIGIN }));
app.use(express.json({ limit: "1mb" }));

async function runStartupChecks() {
  logger.info("Running system startup checks...");

  // 1. Env check
  if (!env.DATABASE_URL) {
    logger.warn("WARNING: DATABASE_URL is not defined. Database features will be unavailable.");
  }

  // 2. Database check
  try {
    await db.$connect();
    await db.$executeRawUnsafe("SELECT 1;");
    logger.info("PostgreSQL connection verified successfully.");
  } catch (err) {
    logger.error("CRITICAL WARNING: PostgreSQL is offline or misconfigured. Database features will be unavailable.");
    logger.error(err instanceof Error ? err.message : String(err));
  }

  // 3. Redis check
  if (env.REDIS_URL) {
    const redisOk = await cache.ping();
    if (redisOk) {
      logger.info("Redis connection verified successfully.");
    } else {
      logger.warn("WARNING: Redis connection failed. Cache is running in degraded mode (in-memory fallback).");
    }
  } else {
    logger.info("Redis URL not configured. Cache is running in in-memory mode.");
  }
}

app.get("/health", async (_req, res) => {
  let dbOk = false;
  try {
    await db.$executeRawUnsafe("SELECT 1;");
    dbOk = true;
  } catch {}

  const redisOk = await cache.ping();

  res.json({
    ok: dbOk,
    service: "repo-doctor-api",
    dependencies: {
      database: dbOk ? "connected" : "disconnected",
      cache: env.REDIS_URL ? (redisOk ? "connected" : "failed") : "memory",
      ai: env.OPENAI_API_KEY || process.env.GEMINI_API_KEY ? "configured" : "unconfigured"
    }
  });
});

app.use("/auth", authRouter);
app.use("/repositories", repositoriesRouter);
app.use("/analysis", analysisRouter);

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = error instanceof Error ? error.message : "Unexpected error";
  res.status(400).json({ error: message });
});

app.listen(env.API_PORT, async () => {
  logger.info(`Repo Doctor API listening on http://localhost:${env.API_PORT}`);
  await runStartupChecks();
});

