import { promisify } from "node:util";
import { gunzip, gunzipSync } from "node:zlib";

const gunzipAsync = promisify(gunzip);
const DEFAULT_MAX_UNPACKED = 512 * 1024 * 1024;

export interface TarEntry {
  path: string;
  content: Buffer;
}

export interface ExtractOptions {
  /** Keep only entries whose (prefix-stripped) path passes this filter. */
  include: (path: string, size: number) => boolean;
  /** Drop the first path segment, as GitHub tarballs wrap everything in "<owner>-<repo>-<sha>/". */
  stripFirstSegment?: boolean;
  /** Safety valve for decompressed size. */
  maxUnpackedBytes?: number;
}

/**
 * Minimal ustar/pax reader for gzip'd tarballs. Handles the pax extended headers and
 * GNU long names GitHub emits for long paths; everything else is skipped.
 */
export function extractTarGz(gz: Buffer, options: ExtractOptions): TarEntry[] {
  return readTar(gunzipSync(gz, { maxOutputLength: options.maxUnpackedBytes ?? DEFAULT_MAX_UNPACKED }), options);
}

/**
 * The same, decompressing on the libuv thread pool so a large archive does not block the
 * event loop (HTTP requests and job heartbeats keep running). Use this in the server.
 */
export async function extractTarGzAsync(gz: Buffer, options: ExtractOptions): Promise<TarEntry[]> {
  return readTar(await gunzipAsync(gz, { maxOutputLength: options.maxUnpackedBytes ?? DEFAULT_MAX_UNPACKED }), options);
}

function readTar(tar: Buffer, options: ExtractOptions): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  let pendingLongName: string | null = null;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break; // end-of-archive marker

    const size = parseOctal(header.subarray(124, 136));
    const dataStart = offset + 512;
    // A size that is not a non-negative number, or runs past the archive, means the archive is
    // corrupt: stop rather than move the offset backwards (an endless loop) or read a cut file.
    if (!Number.isSafeInteger(size) || size < 0 || dataStart + size > tar.length) break;
    const type = String.fromCharCode(header[156] || 48); // NUL means a regular file
    const data = tar.subarray(dataStart, dataStart + size);
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (type === "x") {
      pendingLongName = parsePaxPath(data.toString("utf8")) ?? pendingLongName;
      continue;
    }
    if (type === "L") {
      pendingLongName = data.toString("utf8").replace(/\0+$/, "");
      continue;
    }
    if (type === "g") continue; // global header (GitHub puts the commit id here)

    let path = pendingLongName ?? readName(header);
    pendingLongName = null;
    if (type !== "0") continue; // directories, symlinks, etc.

    if (options.stripFirstSegment) path = path.slice(path.indexOf("/") + 1);
    if (!path || !options.include(path, size)) continue;
    entries.push({ path, content: Buffer.from(data) });
  }

  return entries;
}

function readName(header: Buffer): string {
  const name = cString(header.subarray(0, 100));
  const magic = cString(header.subarray(257, 263));
  const prefix = magic.startsWith("ustar") ? cString(header.subarray(345, 500)) : "";
  return prefix ? `${prefix}/${name}` : name;
}

function parsePaxPath(body: string): string | null {
  // Records look like "<len> key=value\n"
  for (const record of body.split("\n")) {
    const match = record.match(/^\d+ path=(.*)$/);
    if (match) return match[1];
  }
  return null;
}

function parseOctal(field: Buffer): number {
  const text = cString(field).trim();
  if (!text) return 0;
  return /^[0-7]+$/.test(text) ? parseInt(text, 8) : Number.NaN;
}

function cString(field: Buffer): string {
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? field.length : end).toString("utf8");
}
