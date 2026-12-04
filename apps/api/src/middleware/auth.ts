import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

export interface AuthUser {
  id: string;
  email: string;
  role: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express request augmentation requires a namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const SESSION_COOKIE = "rd_session";
/** Browsers must send this header on cookie-authenticated writes (see requireAuth). */
export const CSRF_HEADER = "x-requested-with";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Accepts either an httpOnly session cookie (the web app) or a bearer token (API clients).
 *
 * Cookie sessions are CSRF-protected twice: the cookie is SameSite=Lax, and writes must
 * carry a custom header. A custom header forces a CORS preflight, which only the
 * configured WEB_ORIGIN passes, so another site cannot forge the request.
 */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const bearer = header?.startsWith("Bearer ") ? header.slice(7) : null;
  const cookie = bearer ? null : readCookie(req, SESSION_COOKIE);
  const token = bearer ?? cookie;

  if (!token) {
    return res.status(401).json({ error: "Not signed in" });
  }

  if (cookie && !SAFE_METHODS.has(req.method) && !req.headers[CSRF_HEADER]) {
    return res.status(403).json({ error: "Missing X-Requested-With header" });
  }

  try {
    req.user = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] }) as AuthUser;
    return next();
  } catch {
    return res.status(401).json({ error: "Session expired or invalid" });
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== "admin") {
    return res.status(403).json({ error: "Admin access required" });
  }
  return next();
}

export function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}
