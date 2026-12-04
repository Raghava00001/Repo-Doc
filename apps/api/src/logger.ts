import pino from "pino";

/** Paths that must never reach logs: credentials, session cookies, tokens. */
export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
  "password",
  "passwordHash",
  "token",
  "githubTokenEnc"
];

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: REDACT_PATHS
});
