import express from "express";
import cors from "cors";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import { allowedOrigins, env } from "./config/env.js";
import { analysisRouter } from "./routes/analysis.js";
import { authRouter } from "./routes/auth.js";
import { repositoriesRouter } from "./routes/repositories.js";
import { logger } from "./logger.js";
import { db } from "./db.js";
import { cache } from "./cache.js";
import { HttpError } from "./httpError.js";

export function createApp() {
  const app = express();

  if (env.TRUST_PROXY) app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === "/health" } }));
  // credentials: the web app authenticates with an httpOnly session cookie.
  app.use(cors({ origin: allowedOrigins, credentials: true }));
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", async (_req, res) => {
    let dbOk = false;
    try {
      await db.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      // reported below
    }

    const redisOk = await cache.ping();

    res.status(dbOk ? 200 : 503).json({
      ok: dbOk,
      service: "repo-doctor-api",
      dependencies: {
        database: dbOk ? "connected" : "disconnected",
        cache: env.REDIS_URL ? (redisOk ? "connected" : "failed") : "memory",
        ai: env.OPENAI_API_KEY || env.GEMINI_API_KEY ? "configured" : "unconfigured"
      }
    });
  });

  app.use("/auth", authRouter);
  app.use("/repositories", repositoriesRouter);
  app.use("/analysis", analysisRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  // Express 5 forwards rejected promises from async handlers here.
  app.use((error: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof ZodError) {
      return res.status(400).json({
        error: error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`).join("; ")
      });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return res.status(409).json({ error: "That record already exists" });
    }
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message });
    }
    if (isBodyParserError(error)) {
      return res.status(error.status).json({ error: error.expose ? error.message : "Invalid request body" });
    }

    req.log.error({ err: error }, "unhandled request error");
    return res.status(500).json({ error: "Internal server error" });
  });

  return app;
}

function isBodyParserError(error: unknown): error is { status: number; expose: boolean; message: string } {
  return typeof error === "object" && error !== null && "status" in error && "type" in error && typeof (error as { status: unknown }).status === "number";
}
