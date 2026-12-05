import { Router, type Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config/env.js";
import { encryptSecret } from "../crypto.js";
import { db } from "../db.js";
import { HttpError } from "../httpError.js";
import { CSRF_HEADER, requireAuth, SESSION_COOKIE } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";

export const authRouter = Router();

const SESSION_DAYS = 7;

// Slow down credential stuffing and signup spam: per client IP.
const credentialLimiter = rateLimit({ name: "auth", windowMs: 15 * 60 * 1000, max: 30, key: (req) => req.ip ?? "unknown" });

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  // bcrypt only uses the first 72 bytes
  password: z.string().min(8).max(72),
  /** API clients that cannot hold cookies can ask for a bearer token in the response body. */
  issueToken: z.boolean().optional()
});

const registration = credentials.extend({
  name: z.string().trim().min(1).max(100).default("Repo Doctor User")
});

type DbUser = { id: string; email: string; name: string; role: string; githubTokenEnc: string | null };

authRouter.post("/register", credentialLimiter, async (req, res) => {
  const input = registration.parse(req.body);
  const passwordHash = await bcrypt.hash(input.password, 12);
  const user = await db.user.create({
    data: { email: input.email, name: input.name, passwordHash }
  });
  res.status(201).json(startSession(res, user, input.issueToken));
});

authRouter.post("/login", credentialLimiter, async (req, res) => {
  const input = credentials.parse(req.body);
  const user = await db.user.findUnique({ where: { email: input.email } });
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new HttpError(401, "Invalid email or password");
  }
  res.json(startSession(res, user, input.issueToken));
});

authRouter.post("/logout", (req, res) => {
  // Same CSRF rule as other cookie writes, so a third-party page can't sign users out.
  if (!req.headers[CSRF_HEADER]) throw new HttpError(403, "Missing X-Requested-With header");
  res.clearCookie(SESSION_COOKIE, cookieOptions());
  res.status(204).end();
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const user = await db.user.findUnique({ where: { id: req.user!.id } });
  if (!user) throw new HttpError(401, "Account no longer exists");
  res.json({ user: publicUser(user) });
});

/** Save the user's GitHub token (needed for private repos). Verified against GitHub first. */
authRouter.put("/github-token", requireAuth, async (req, res) => {
  const { token } = z.object({ token: z.string().trim().min(20).max(255) }).parse(req.body);

  const check = await fetch("https://api.github.com/user", {
    headers: { Authorization: `Bearer ${token}`, "User-Agent": "repo-doctor", Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(10_000)
  }).catch(() => null);
  if (!check) throw new HttpError(502, "Could not reach GitHub to verify the token. Try again.");
  if (check.status === 401) throw new HttpError(400, "GitHub rejected this token.");
  if (!check.ok) throw new HttpError(502, `GitHub returned ${check.status} while verifying the token.`);
  const login = ((await check.json()) as { login?: string }).login ?? null;

  const user = await db.user.update({ where: { id: req.user!.id }, data: { githubTokenEnc: encryptSecret(token) } });
  res.json({ user: publicUser(user), githubLogin: login });
});

authRouter.delete("/github-token", requireAuth, async (req, res) => {
  const user = await db.user.update({ where: { id: req.user!.id }, data: { githubTokenEnc: null } });
  res.json({ user: publicUser(user) });
});

function startSession(res: Response, user: DbUser, issueToken?: boolean) {
  const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: `${SESSION_DAYS}d`
  });
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(), maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000 });
  return issueToken ? { user: publicUser(user), token } : { user: publicUser(user) };
}

function cookieOptions() {
  return { httpOnly: true, sameSite: "lax" as const, secure: env.COOKIE_SECURE ?? env.NODE_ENV === "production", path: "/" };
}

function publicUser(user: DbUser) {
  return { id: user.id, email: user.email, name: user.name, role: user.role, hasGithubToken: Boolean(user.githubTokenEnc) };
}
