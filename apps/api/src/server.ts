import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./logger.js";
import { db } from "./db.js";
import { cache } from "./cache.js";
import { indexWorker } from "./services/repoIndexer.js";

async function runStartupChecks() {
  logger.info("Running system startup checks...");

  try {
    await db.$connect();
    await db.$queryRaw`SELECT 1`;
    logger.info("PostgreSQL connection verified successfully.");
  } catch (err) {
    logger.error({ err }, "PostgreSQL is offline or misconfigured. Database features will be unavailable until it recovers.");
  }

  // Started regardless: if the database is down the worker keeps retrying and resumes on its own.
  indexWorker.start();
  logger.info({ worker: indexWorker.workerId }, "indexing worker started");

  if (env.REDIS_URL) {
    if (await cache.ping()) logger.info("Redis connection verified successfully.");
    else logger.warn("Redis connection failed. Cache is running in degraded mode (in-memory fallback).");
  } else {
    logger.info("Redis URL not configured. Cache is running in in-memory mode.");
  }

  if (env.JWT_SECRET === "dev-secret-change-before-production") {
    logger.warn("JWT_SECRET is the development default. Set a random secret before exposing this API.");
  }
}

const server = createApp().listen(env.API_PORT, async () => {
  logger.info(`Repo Doctor API listening on http://localhost:${env.API_PORT}`);
  await runStartupChecks();
});

function shutdown(signal: string) {
  logger.info({ signal }, "shutting down");
  indexWorker.stop();
  server.close(async () => {
    await db.$disconnect().catch(() => undefined);
    process.exit(0);
  });
  // Don't hang forever on keep-alive connections.
  setTimeout(() => process.exit(0), 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
