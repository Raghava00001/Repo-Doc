import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config/env.js";
import { db } from "../db.js";

export const authRouter = Router();

const authSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).default("Repo Doctor User"),
  password: z.string().min(8)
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

