import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  API_PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().default("postgresql://repo_doctor:repo_doctor@localhost:5432/repo_doctor?schema=public"),
  REDIS_URL: z.string().optional(),
  JWT_SECRET: z.string().default("dev-secret-change-before-production"),
  OPENAI_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GITHUB_TOKEN: z.string().optional(),
  WEB_ORIGIN: z.string().default("http://localhost:5173")
});

export const env = schema.parse(process.env);
