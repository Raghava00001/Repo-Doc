import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { extractTarGz } from "./tarball.js";

function header(name: string, size: number, type: string): Buffer {
  const block = Buffer.alloc(512);
  block.write(name.slice(0, 100), 0, "utf8");
  block.write(size.toString(8).padStart(11, "0") + "\0", 124, "ascii");
  block.write(type, 156, "ascii");
  block.write("ustar\0", 257, "ascii");
  return block;
}

function entry(name: string, body: string, type = "0"): Buffer {
  const data = Buffer.from(body, "utf8");
  const padded = Buffer.alloc(Math.ceil(data.length / 512) * 512);
  data.copy(padded);
  return Buffer.concat([header(name, data.length, type), padded]);
}

function pax(path: string): string {
  const record = ` path=${path}\n`;
  let len = record.length;
  len += String(len + String(len).length).length;
  return `${len}${record}`;
}

describe("extractTarGz", () => {
  it("strips GitHub's wrapper directory, follows pax long names and filters entries", () => {
    const longPath = `acme-repo-abc123/${"deep/".repeat(30)}file.ts`;
    const archive = gzipSync(
      Buffer.concat([
        entry("pax_global_header", pax("ignored"), "g"),
        entry("acme-repo-abc123/", "", "5"),
        entry("acme-repo-abc123/src/index.ts", "export const a = 1;"),
        entry("acme-repo-abc123/logo.png", "binary"),
        entry("PaxHeader", pax(longPath), "x"),
        entry("acme-repo-abc123/truncated-name", "export const deep = true;"),
        Buffer.alloc(1024)
      ])
    );

    const entries = extractTarGz(archive, { stripFirstSegment: true, include: (path) => path.endsWith(".ts") });

    expect(entries.map((e) => e.path)).toEqual(["src/index.ts", longPath.slice(longPath.indexOf("/") + 1)]);
    expect(entries[0].content.toString()).toBe("export const a = 1;");
    expect(entries[1].content.toString()).toBe("export const deep = true;");
  });
});
