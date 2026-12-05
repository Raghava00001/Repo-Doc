import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "./crypto.js";

describe("secret encryption", () => {
  it("round-trips a token", () => {
    const sealed = encryptSecret("ghp_example");
    expect(sealed.split(".")).toHaveLength(4);
    expect(decryptSecret(sealed)).toBe("ghp_example");
  });

  it("rejects a truncated authentication tag", () => {
    const [version, iv, tag, data] = encryptSecret("ghp_example").split(".");
    const shortTag = Buffer.from(tag, "base64url").subarray(0, 4).toString("base64url");
    expect(decryptSecret([version, iv, shortTag, data].join("."))).toBeNull();
  });

  it("rejects tampered data and malformed values", () => {
    const [version, iv, tag, data] = encryptSecret("ghp_example").split(".");
    const flipped = Buffer.from(data, "base64url");
    flipped[0] ^= 1;
    expect(decryptSecret([version, iv, tag, flipped.toString("base64url")].join("."))).toBeNull();
    expect(decryptSecret(`${encryptSecret("x")}.extra`)).toBeNull();
    expect(decryptSecret("v2.a.b.c")).toBeNull();
    expect(decryptSecret("")).toBeNull();
  });
});
