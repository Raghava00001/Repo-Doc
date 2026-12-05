import "dotenv/config";
import { z } from "zod";

const DEV_JWT_SECRET = "dev-secret-change-before-production";

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    API_PORT: z.coerce.number().default(4000),
    DATABASE_URL: z.string().default("postgresql://repo_doctor:repo_doctor@localhost:5432/repo_doctor?schema=public"),
    REDIS_URL: z.string().optional(),
    JWT_SECRET: z.string().default(DEV_JWT_SECRET),
    OPENAI_API_KEY: z.string().optional(),
    GEMINI_API_KEY: z.string().optional(),
    GITHUB_TOKEN: z.string().optional(),
    /** Key for encrypting users' GitHub tokens at rest. Defaults to a key derived from JWT_SECRET. */
    TOKEN_ENCRYPTION_KEY: z.string().min(32).optional(),
    /** Comma-separated list of allowed browser origins. */
    WEB_ORIGIN: z.string().default("http://localhost:5173"),
    /** Set when running behind a reverse proxy (nginx, a load balancer) so client IPs are read correctly. */
    TRUST_PROXY: z
      .string()
      .optional()
      .transform((value) => value?.toLowerCase() === "true" || value === "1"),
    /**
     * Mark the session cookie Secure (sent over HTTPS only). Defaults to on in production.
     * Browsers accept Secure cookies on http://localhost, so only turn this off to try a
     * production build over plain HTTP on another host, never on a public deployment.
     */
    COOKIE_SECURE: z
      .string()
      .optional()
      .transform((value) => (value === undefined || value === "" ? undefined : value.toLowerCase() === "true" || value === "1"))
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV !== "production") return;
    if (value.JWT_SECRET === DEV_JWT_SECRET || value.JWT_SECRET.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["JWT_SECRET"],
        message: "JWT_SECRET must be set to a random value of at least 32 characters in production"
      });
    }
  });

export const env = schema.parse({
  ...process.env,
  // Treat empty strings from .env templates as "not set".
  OPENAI_API_KEY: process.env.OPENAI_API_KEY || undefined,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || undefined,
  GITHUB_TOKEN: process.env.GITHUB_TOKEN || undefined,
  TOKEN_ENCRYPTION_KEY: process.env.TOKEN_ENCRYPTION_KEY || undefined,
  REDIS_URL: process.env.REDIS_URL || undefined
});

export const allowedOrigins = env.WEB_ORIGIN.split(",").map((origin) => origin.trim()).filter(Boolean);
