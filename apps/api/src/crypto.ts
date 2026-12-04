import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { env } from "./config/env.js";

/**
 * AES-256-GCM for secrets at rest (users' GitHub tokens).
 * Key: TOKEN_ENCRYPTION_KEY if set, otherwise derived from JWT_SECRET with HKDF, so
 * rotating JWT_SECRET without setting TOKEN_ENCRYPTION_KEY makes stored tokens unreadable
 * (users then re-enter them).
 */
const key = Buffer.from(
  hkdfSync("sha256", env.TOKEN_ENCRYPTION_KEY ?? env.JWT_SECRET, "repo-doctor", "secret-encryption-v1", 32)
);

const VERSION = "v1";

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

/** Returns null when the value is malformed or was encrypted with a different key. */
export function decryptSecret(sealed: string): string | null {
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== VERSION || !iv || !tag || !data) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
