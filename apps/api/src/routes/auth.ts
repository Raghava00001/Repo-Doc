import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config/env.js";
import { db } from "../db.js";
import { rateLimit } from "../middleware/rateLimit.js";

export const authRouter = Router();

// Slow down credential stuffing and signup spam: per client IP.
authRouter.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 30, key: (req) => req.ip ?? "unknown" }));

const authSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().min(1).max(100).default("Repo Doctor User"),
  // bcrypt only uses the first 72 bytes
  password: z.string().min(8).max(72)
});

authRouter.post("/register", async (req, res) => {
  const input = authSchema.parse(req.body);
  const passwordHash = await bcrypt.hash(input.password, 12);
  const user = await db.user.create({
    data: { email: input.email, name: input.name, passwordHash }
  });
  res.status(201).json({ token: sign(user), user: publicUser(user) });
});

authRouter.post("/login", async (req, res) => {
  const input = authSchema.pick({ email: true, password: true }).parse(req.body);
  const user = await db.user.findUnique({ where: { email: input.email } });
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    return res.status(401).json({ error: "Invalid credentials" });
  }
  return res.json({ token: sign(user), user: publicUser(user) });
});

function sign(user: { id: string; email: string; role: string }) {
  return jwt.sign({ id: user.id, email: user.email, role: user.role }, env.JWT_SECRET, { expiresIn: "7d" });
}

function publicUser(user: { id: string; email: string; name: string; role: string }) {
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

