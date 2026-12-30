/**
 * Real import-graph extraction.
 *
 * Parses import statements from source text and resolves them to files inside the
 * repository. Only internal edges are kept (third-party packages are dropped), so the
 * result maps each source file to the repo files it depends on.
 *
 * Parsing is regex-based rather than AST-based: it is fast, dependency-free, and
 * accurate enough for the common import forms in each supported language.
 */

export type ImportGraph = Record<string, string[]>;

const JS_EXTENSIONS = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts", "vue", "svelte"];
const PARSEABLE = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts|vue|svelte|py|go|rs|java|kt)$/;

export function isParseableSource(path: string): boolean {
  return PARSEABLE.test(path) && !/(^|\/)(node_modules|dist|build|vendor|target|\.next|coverage)\//.test(path);
}

// --- Specifier extraction ---

export function extractImportSpecifiers(path: string, content: string): string[] {
  const ext = extensionOf(path);
  const text = stripComments(content, ext);
  if (JS_EXTENSIONS.includes(ext)) return extractJs(text);
  if (ext === "py") return extractPython(text);
  if (ext === "go") return extractGo(text);
  if (ext === "rs") return extractRust(text);
  if (ext === "java" || ext === "kt") return extractJvm(text);
  return [];
}

function extractJs(source: string): string[] {
  const specs = new Set<string>();
  // Generated code in template literals and examples in comment lines are not imports.
  // Only whole comment lines are dropped, so strings such as "src/**/*.ts" are left alone.
  const text = source
    .replace(/`(?:\\[\s\S]|[^`\\])*`/g, "``")
    .replace(/^[ \t]*(?:\/\/|\/\*|\*).*$/gm, "");
  const patterns = [
    /\bimport\s+(?:type\s+)?[\w*{}\s,$]*?\s*from\s*["']([^"']+)["']/g,
    /\bexport\s+(?:type\s+)?[\w*{}\s,$]*?\s*from\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) specs.add(match[1]);
  }
  return [...specs];
}

function extractPython(source: string): string[] {
  const specs = new Set<string>();
  // Code quoted in docstrings or triple-quoted strings is not an import.
  const text = source.replace(/("""|''')[\s\S]*?\1/g, "").replace(/#.*$/gm, "");
  // The names may be parenthesised, or continued with a backslash, over several lines.
  for (const match of text.matchAll(/^[ \t]*from\s+(\.*[\w.]*)\s+import\s+(\([^)]*\)|(?:\\\r?\n|[^\n])+)/gm)) {
    const base = match[1];
    const names = match[2].replace(/[()\\]/g, "").split(",").map((n) => n.trim().split(/\s+/)[0]).filter(Boolean);
    specs.add(base);
    // `from pkg import module` may name submodules; let the resolver try each.
    for (const name of names) {
      if (name !== "*") specs.add(base.endsWith(".") ? `${base}${name}` : `${base}.${name}`);
    }
  }
  for (const match of text.matchAll(/^[ \t]*import\s+([\w.]+(?:\s*,\s*[\w.]+)*)/gm)) {
    for (const name of match[1].split(",")) specs.add(name.trim());
  }
  return [...specs];
}

function extractGo(text: string): string[] {
  const specs = new Set<string>();
  for (const match of text.matchAll(/\bimport\s*\(([\s\S]*?)\)/g)) {
    for (const inner of match[1].matchAll(/"([^"]+)"/g)) specs.add(inner[1]);
  }
  for (const match of text.matchAll(/\bimport\s+(?:[\w.]+\s+)?"([^"]+)"/g)) specs.add(match[1]);
  return [...specs];
}

const RUST_STD_CRATES = new Set(["std", "core", "alloc", "proc_macro", "test"]);

function extractRust(text: string): string[] {
  const specs = new Set<string>();
  for (const match of text.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm)) specs.add(`mod:${match[1]}`);
  for (const match of text.matchAll(/\buse\s+(::)?([\w:{}\s,*]+?)\s*;/g)) {
    for (const path of expandRustUse(match[2])) {
      const head = path.split("::")[0];
      if (head === "crate" || head === "self" || head === "super") specs.add(path);
      else if (!RUST_STD_CRATES.has(head)) specs.add(`ext:${path}`); // another crate, maybe in this workspace
    }
  }
  for (const match of text.matchAll(/\bextern\s+crate\s+(\w+)/g)) {
    if (!RUST_STD_CRATES.has(match[1])) specs.add(`ext:${match[1]}`);
  }
  return [...specs];
}

/** Expand `a::{b, c::{d, e}, self}` into ["a::b", "a::c::d", "a::c::e", "a"]. */
export function expandRustUse(tree: string): string[] {
  const text = tree.replace(/\s+as\s+\w+/g, "").replace(/\s+/g, "");
  const open = text.indexOf("{");
  if (open === -1) {
    const path = text.replace(/::\*$/, "").replace(/::self$/, "");
    return path ? [path] : [];
  }
  const prefix = text.slice(0, open); // includes trailing "::" when present
  let depth = 0;
  let close = -1;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) {
      close = i;
      break;
    }
  }
  if (close === -1) return [];
  const items: string[] = [];
  let start = open + 1;
  depth = 0;
  for (let i = open + 1; i < close; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}") depth--;
    else if (text[i] === "," && depth === 0) {
      items.push(text.slice(start, i));
      start = i + 1;
    }
  }
  items.push(text.slice(start, close));
  return items.filter(Boolean).flatMap((item) => (item === "self" ? expandRustUse(prefix.replace(/::$/, "")) : expandRustUse(prefix + item)));
}

function extractJvm(text: string): string[] {
  const specs = new Set<string>();
  for (const match of text.matchAll(/^\s*import\s+(?:static\s+)?([\w.]+)(?:\.\*)?\s*;?/gm)) specs.add(match[1]);
  return [...specs];
}

function stripComments(content: string, ext: string): string {
  if (ext === "py") return content.replace(/^\s*#.*$/gm, "");
  // Strings are matched first and kept, so a glob such as "src/*" does not open a comment and
  // swallow the code after it. Only JavaScript quotes strings with ' and `: in Rust ' also marks
  // a lifetime. Line comments need whitespace or a line start before the slashes.
  const comments = JS_EXTENSIONS.includes(ext)
    ? /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`)|\/\*[\s\S]*?\*\/|(^|[\s;])\/\/.*$/gm
    : /("(?:\\.|[^"\\\n])*")|\/\*[\s\S]*?\*\/|(^|[\s;])\/\/.*$/gm;
  return content.replace(comments, (_match, text?: string, before?: string) => text ?? before ?? "");
}

// --- Resolution ---

interface ResolverIndex {
  files: Set<string>;
  /** Python module path (no extension, __init__ collapsed) -> file */
  pyModules: Map<string, string>;
  /** Last module segment -> Python modules ending in it, for source-root suffix matching */
  pyByLastSegment: Map<string, string[]>;
  /** Class name -> JVM files ("com/acme/Foo" without extension) */
  jvmByName: Map<string, string[]>;
  /** Directory -> non-test Go files in it */
  goDirs: Map<string, string[]>;
  /** go.mod directory -> module path */
  goModules: { dir: string; module: string }[];
  /** Directories that contain a package.json, deepest first */
  packageRoots: string[];
  /** tsconfig/jsconfig path mappings, deepest config first */
  tsConfigs: TsPathConfig[];
  /** Workspace package name -> its directory and entry candidates (monorepos) */
  workspacePackages: Map<string, { dir: string; entries: string[] }>;
  /** Rust crate name (dashes as underscores) -> its library root file */
  rustCrates: Map<string, string>;
}

interface TsPathConfig {
  /** Directory the config applies to (the files under it). */
  scope: string;
  /** Directory bare `baseUrl` imports resolve against. */
  baseDir: string;
  hasBaseUrl: boolean;
  /** Directory `paths` targets resolve against: `baseUrl` if set, else the config that defines `paths`. */
  pathsDir: string;
  paths: { prefix: string; suffix: string; wildcard: boolean; targets: string[] }[];
}

export interface ImportGraphConfigFiles {
  /** go.mod files: path -> content */
  goMods?: Map<string, string>;
  /** tsconfig*.json / jsconfig.json: path -> content */
  tsConfigs?: Map<string, string>;
  /** package.json files: path -> content */
  packageJsons?: Map<string, string>;
  /** Cargo.toml files: path -> content */
  cargoTomls?: Map<string, string>;
}

export function buildImportGraph(sources: Map<string, string>, allPaths: string[], configs: ImportGraphConfigFiles = {}): ImportGraph {
  const index = buildIndex(allPaths, configs);
  const graph: ImportGraph = {};

  for (const [path, content] of sources) {
    const targets = new Set<string>();
    for (const spec of extractImportSpecifiers(path, content)) {
      for (const resolved of resolveSpecifier(path, spec, index)) {
        if (resolved !== path) targets.add(resolved);
      }
    }
    graph[path] = [...targets].sort();
  }

  return graph;
}

function buildIndex(allPaths: string[], configs: ImportGraphConfigFiles): ResolverIndex {
  const goModFiles = configs.goMods ?? new Map<string, string>();
  const files = new Set(allPaths);
  const pyModules = new Map<string, string>();
  const pyByLastSegment = new Map<string, string[]>();
  const jvmByName = new Map<string, string[]>();
  const push = (map: Map<string, string[]>, key: string, value: string) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(value);
  };
  const goDirs = new Map<string, string[]>();

  for (const path of allPaths) {
    const ext = extensionOf(path);
    if (ext === "py") {
      const mod = path.replace(/\.py$/, "").replace(/\/__init__$/, "");
      pyModules.set(mod, path);
      push(pyByLastSegment, mod.split("/").pop()!, mod);
    } else if (ext === "java" || ext === "kt") {
      push(jvmByName, path.split("/").pop()!.replace(/\.(java|kt)$/, ""), path);
    } else if (ext === "go" && !path.endsWith("_test.go")) {
      const dir = dirOf(path);
      if (!goDirs.has(dir)) goDirs.set(dir, []);
      goDirs.get(dir)!.push(path);
    }
  }

  const goModules = [...goModFiles.entries()]
    .map(([path, content]) => ({ dir: dirOf(path), module: content.match(/^\s*module\s+(\S+)/m)?.[1] ?? "" }))
    .filter((entry) => entry.module)
    .sort((a, b) => b.module.length - a.module.length);

  const packageRoots = allPaths
    .filter((path) => path === "package.json" || path.endsWith("/package.json"))
    .map(dirOf)
    .sort((a, b) => b.length - a.length);

  const workspacePackages = new Map<string, { dir: string; entries: string[] }>();
  for (const [path, content] of configs.packageJsons ?? new Map<string, string>()) {
    const pkg = parseJsonc(content) as { name?: unknown; source?: unknown; main?: unknown; module?: unknown; types?: unknown; exports?: unknown } | null;
    if (!pkg || typeof pkg.name !== "string") continue;
    const dir = dirOf(path);
    // "exports" may be a path, a map of subpaths ({".": ...}) or a map of conditions
    // ({"types": ..., "import": ...}); conditions nest. Take the root entry's paths in the
    // order written, so a "source" condition listed first wins.
    const exportsField = pkg.exports;
    const isSubpathMap = exportsField !== null && typeof exportsField === "object" && !Array.isArray(exportsField) && Object.keys(exportsField).some((key) => key.startsWith("."));
    const exportRoot = isSubpathMap ? (exportsField as Record<string, unknown>)["."] : exportsField;
    const declared = [pkg.source, ...stringLeaves(exportRoot), pkg.module, pkg.main, pkg.types].filter((entry): entry is string => typeof entry === "string");
    // Built entry points usually mirror a source file: dist/index.js -> src/index.ts, and
    // dist/source/index.js -> source/index.ts when the build keeps the source folder name.
    const outDir = /^(\.\/)?(dist|build|lib|out)\//;
    const entries = [...declared, ...declared.map((entry) => entry.replace(outDir, "")), ...declared.map((entry) => entry.replace(outDir, "src/")), "src/index", "index"];
    workspacePackages.set(pkg.name, { dir, entries });
  }

  const tsConfigs = buildTsConfigs(configs.tsConfigs ?? new Map<string, string>(), workspacePackages);

  const rustCrates = new Map<string, string>();
  for (const [path, content] of configs.cargoTomls ?? new Map<string, string>()) {
    const crate = parseCargoToml(content);
    if (!crate) continue;
    const libFile = joinPath(dirOf(path), crate.libPath ?? "src/lib.rs");
    if (files.has(libFile)) rustCrates.set(crate.name.replace(/-/g, "_"), libFile);
  }

  return { files, pyModules, pyByLastSegment, jvmByName, goDirs, goModules, packageRoots, tsConfigs, workspacePackages, rustCrates };
}

/** Just enough TOML to read `[package] name` and `[lib] path`. */
export function parseCargoToml(content: string): { name: string; libPath: string | null } | null {
  let section = "";
  let name: string | null = null;
  let libPath: string | null = null;
  for (const raw of content.split("\n")) {
    const line = raw.replace(/#.*$/, "").trim();
    const header = line.match(/^\[([^\]]+)\]$/);
    if (header) {
      section = header[1].trim();
      continue;
    }
    const kv = line.match(/^(\w+)\s*=\s*"([^"]*)"/);
    if (!kv) continue;
    if (section === "package" && kv[1] === "name") name = kv[2];
    if (section === "lib" && kv[1] === "path") libPath = kv[2];
  }
  return name ? { name, libPath } : null;
}

type TsPathMapping = TsPathConfig["paths"][number];
interface RawTsConfig { extends?: unknown; compilerOptions?: { baseUrl?: unknown; paths?: unknown } }
interface TsOptions { baseUrlDir?: string; paths?: TsPathMapping[]; pathsDir?: string }

/**
 * One resolver config per directory, as the TypeScript compiler picks them: the nearest
 * tsconfig.json (or jsconfig.json) applies to the files below it, with `baseUrl` and `paths`
 * inherited through `extends` (relative paths and workspace packages; a child's value replaces
 * its parent's). Other tsconfig.*.json files only count where no tsconfig.json exists.
 */
function buildTsConfigs(files: Map<string, string>, workspacePackages: ResolverIndex["workspacePackages"]): TsPathConfig[] {
  const raw = new Map<string, RawTsConfig | null>();
  for (const [path, content] of files) raw.set(path, parseJsonc(content) as RawTsConfig | null);

  const memo = new Map<string, TsOptions>();
  const optionsOf = (path: string, chain: Set<string>): TsOptions => {
    const cached = memo.get(path);
    if (cached) return cached;
    const json = raw.get(path);
    if (!json || typeof json !== "object" || chain.has(path)) return {};
    chain.add(path);
    let merged: TsOptions = {};
    for (const parent of Array.isArray(json.extends) ? json.extends : [json.extends]) {
      if (typeof parent !== "string") continue;
      const parentPath = findExtendedConfig(path, parent, raw, workspacePackages);
      if (parentPath) merged = { ...merged, ...optionsOf(parentPath, chain) };
    }
    chain.delete(path);
    const options = json.compilerOptions ?? {};
    const dir = dirOf(path);
    if (typeof options.baseUrl === "string") merged.baseUrlDir = joinPath(dir, options.baseUrl);
    if (options.paths && typeof options.paths === "object") {
      merged.paths = parsePathMappings(options.paths as Record<string, unknown>);
      merged.pathsDir = dir;
    }
    memo.set(path, merged);
    return merged;
  };

  const rank = (path: string) => {
    const name = path.split("/").pop();
    return name === "tsconfig.json" ? 0 : name === "jsconfig.json" ? 1 : 2;
  };
  const chosen = new Map<string, string>();
  for (const path of raw.keys()) {
    const dir = dirOf(path);
    const current = chosen.get(dir);
    if (current === undefined || rank(path) < rank(current) || (rank(path) === rank(current) && path < current)) chosen.set(dir, path);
  }

  const result: TsPathConfig[] = [];
  for (const [scope, path] of chosen) {
    if (!raw.get(path)) continue;
    const options = optionsOf(path, new Set());
    // The nearest tsconfig.json applies even without paths, so an outer config's mappings
    // do not leak into it; other config names only count when they map something.
    if (rank(path) === 2 && options.baseUrlDir === undefined && !options.paths) continue;
    result.push({
      scope,
      hasBaseUrl: options.baseUrlDir !== undefined,
      baseDir: options.baseUrlDir ?? scope,
      pathsDir: options.baseUrlDir ?? options.pathsDir ?? scope,
      paths: options.paths ?? []
    });
  }
  return result.sort((a, b) => b.scope.length - a.scope.length);
}

/** The repository path of the config named by `extends`, or null if it is not in the repository. */
function findExtendedConfig(from: string, spec: string, raw: Map<string, unknown>, workspacePackages: ResolverIndex["workspacePackages"]): string | null {
  const candidates = (base: string) => [base, `${base}.json`, joinPath(base, "tsconfig.json")];
  let options: string[];
  if (spec.startsWith(".") || spec.startsWith("/")) {
    options = candidates(joinPath(dirOf(from), spec));
  } else {
    const parts = spec.split("/");
    const nameLength = spec.startsWith("@") ? 2 : 1;
    const pkg = workspacePackages.get(parts.slice(0, nameLength).join("/"));
    if (!pkg) return null; // a published config package (e.g. @tsconfig/node20) is outside the repository
    const subpath = parts.slice(nameLength).join("/");
    options = subpath ? candidates(joinPath(pkg.dir, subpath)) : [joinPath(pkg.dir, "tsconfig.json")];
  }
  return options.find((candidate) => raw.has(candidate)) ?? null;
}

function parsePathMappings(paths: Record<string, unknown>): TsPathMapping[] {
  const mappings: TsPathMapping[] = [];
  for (const [pattern, targets] of Object.entries(paths)) {
    if (!Array.isArray(targets)) continue;
    const star = pattern.indexOf("*");
    mappings.push({
      prefix: star === -1 ? pattern : pattern.slice(0, star),
      suffix: star === -1 ? "" : pattern.slice(star + 1),
      wildcard: star !== -1,
      targets: targets.filter((t): t is string => typeof t === "string")
    });
  }
  // Longest (most specific) pattern wins, as in TypeScript.
  return mappings.sort((a, b) => b.prefix.length - a.prefix.length);
}

/** JSON with comments and trailing commas, as tsconfig allows. */
export function parseJsonc(content: string): unknown {
  let out = "";
  let inString = false;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inString) {
      out += ch;
      if (ch === "\\") out += content[++i] ?? "";
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && content[i + 1] === "/") {
      while (i < content.length && content[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && content[i + 1] === "*") {
      i = content.indexOf("*/", i + 2);
      if (i === -1) break;
      i++;
    } else {
      out += ch;
    }
  }
  try {
    return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
  } catch {
    return null;
  }
}

function resolveSpecifier(from: string, spec: string, index: ResolverIndex): string[] {
  const ext = extensionOf(from);
  if (JS_EXTENSIONS.includes(ext)) return toList(resolveJs(from, spec, index));
  if (ext === "py") return toList(resolvePython(from, spec, index));
  if (ext === "go") return resolveGo(spec, index);
  if (ext === "rs") return toList(resolveRust(from, spec, index));
  if (ext === "java" || ext === "kt") return toList(resolveJvm(spec, index));
  return [];
}

function resolveJs(from: string, spec: string, index: ResolverIndex): string | null {
  // "." and ".." (and "../../") name a directory: require("..") loads its index file.
  if (spec === "." || spec === ".." || spec.startsWith("./") || spec.startsWith("../")) return probeJsFile(joinPath(dirOf(from), spec), index);
  if (spec.startsWith("/")) return probeJsFile(spec.slice(1), index);
  // Non-relative: tsconfig paths, baseUrl, workspace packages, then the @/ convention.
  return resolveBareJs(from, spec, index);
}

function probeJsFile(base: string, index: ResolverIndex): string | null {
  // TS ESM code imports "./foo.js" for a source file named foo.ts.
  const withoutJsExt = base.replace(/\.(m|c)?jsx?$/, "").replace(/\.d\.ts$/, "");
  // An empty base is the repository root itself (e.g. require("../../") from examples/x/).
  // Declaration files come last: a type-only module ("types" -> types/index.d.ts) is still
  // a dependency, but real source wins when both exist.
  const candidates = base
    ? [base, ...JS_EXTENSIONS.map((e) => `${withoutJsExt}.${e}`), ...JS_EXTENSIONS.map((e) => `${base}/index.${e}`), `${withoutJsExt}.d.ts`, `${base}/index.d.ts`]
    : [...JS_EXTENSIONS.map((e) => `index.${e}`), "index.d.ts"];
  return candidates.find((candidate) => index.files.has(candidate) && !candidate.endsWith(".json")) ?? null;
}

function resolveBareJs(from: string, spec: string, index: ResolverIndex): string | null {
  const config = index.tsConfigs.find((c) => c.scope === "" || from.startsWith(`${c.scope}/`));
  if (config) {
    for (const mapping of config.paths) {
      const matches = mapping.wildcard
        ? spec.startsWith(mapping.prefix) && spec.endsWith(mapping.suffix) && spec.length >= mapping.prefix.length + mapping.suffix.length
        : spec === mapping.prefix;
      if (!matches) continue;
      const captured = mapping.wildcard ? spec.slice(mapping.prefix.length, spec.length - mapping.suffix.length) : "";
      for (const target of mapping.targets) {
        const hit = probeJsFile(joinPath(config.pathsDir, target.replace("*", captured)), index);
        if (hit) return hit;
      }
    }
    if (config.hasBaseUrl) {
      const hit = probeJsFile(joinPath(config.baseDir, spec), index);
      if (hit) return hit;
    }
  }

  // Workspace packages: "@acme/ui" or "@acme/ui/button"
  const parts = spec.split("/");
  const nameLength = spec.startsWith("@") ? 2 : 1;
  const pkg = index.workspacePackages.get(parts.slice(0, nameLength).join("/"));
  if (pkg) {
    const subpath = parts.slice(nameLength).join("/");
    if (subpath) return probeJsFile(joinPath(pkg.dir, subpath), index) ?? probeJsFile(joinPath(pkg.dir, `src/${subpath}`), index);
    for (const entry of pkg.entries) {
      const hit = probeJsFile(joinPath(pkg.dir, entry), index);
      if (hit) return hit;
    }
    return null;
  }

  if (spec.startsWith("@/") || spec.startsWith("~/")) {
    const root = index.packageRoots.find((r) => r === "" || from.startsWith(`${r}/`)) ?? "";
    return probeJsFile(joinPath(root, `src/${spec.slice(2)}`), index);
  }
  return null; // third-party package
}

function resolvePython(from: string, spec: string, index: ResolverIndex): string | null {
  if (spec.startsWith(".")) {
    const dots = spec.match(/^\.+/)![0].length;
    let dir = dirOf(from);
    for (let i = 1; i < dots; i++) dir = dirOf(dir);
    const rest = spec.slice(dots).replace(/\./g, "/");
    const mod = rest ? joinPath(dir, rest) : dir;
    return index.pyModules.get(mod) ?? null;
  }

  const modPath = spec.replace(/\./g, "/");
  const exact = index.pyModules.get(modPath);
  if (exact) return exact;

  // Source roots such as src/ or backend/: match on a path suffix, prefer the shortest path.
  // The part before the match must be a plain directory, not a package: `from types import X`
  // is the standard library, not `src/click/types.py` inside the click package.
  let best: string | null = null;
  for (const mod of index.pyByLastSegment.get(modPath.split("/").pop()!) ?? []) {
    const file = index.pyModules.get(mod)!;
    if (!mod.endsWith(`/${modPath}`)) continue;
    const root = mod.slice(0, -(modPath.length + 1));
    if (index.pyModules.has(root)) continue;
    if (!best || file.length < best.length) best = file;
  }
  return best;
}

function resolveGo(spec: string, index: ResolverIndex): string[] {
  for (const { dir, module } of index.goModules) {
    if (spec === module || spec.startsWith(`${module}/`)) {
      const sub = spec.slice(module.length).replace(/^\//, "");
      const target = joinPath(dir, sub);
      return (index.goDirs.get(target) ?? []).slice(0, 25);
    }
  }
  return [];
}

function resolveRust(from: string, spec: string, index: ResolverIndex): string | null {
  const fromDir = dirOf(from);
  const fileStem = from.split("/").pop()!.replace(/\.rs$/, "");
  const ownsDir = ["mod", "main", "lib"].includes(fileStem);
  // Directory that holds this module's children.
  const childDir = ownsDir ? fromDir : joinPath(fromDir, fileStem);

  const tryModule = (dir: string, segments: string[]): string | null => {
    // Longest prefix first: crate::a::b::Item may be module a/b or a (with Item inside).
    for (let n = segments.length; n > 0; n--) {
      const base = joinPath(dir, segments.slice(0, n).join("/"));
      for (const candidate of [`${base}.rs`, `${base}/mod.rs`]) {
        if (index.files.has(candidate)) return candidate;
      }
    }
    return null;
  };

  if (spec.startsWith("mod:")) return tryModule(childDir, [spec.slice(4)]);

  if (spec.startsWith("ext:")) {
    // Another crate in the same workspace: `use grep_searcher::sink::Sink`.
    const [crateName, ...segments] = spec.slice(4).split("::");
    const libFile = index.rustCrates.get(crateName);
    if (!libFile) return null; // third-party crate
    return (segments.length ? tryModule(dirOf(libFile), segments) : null) ?? libFile;
  }

  const [head, ...segments] = spec.split("::");
  if (head === "crate") {
    const crateRoot = findCrateRoot(from, index);
    return crateRoot === null ? null : tryModule(crateRoot, segments);
  }
  if (head === "self") return tryModule(childDir, segments);
  if (head === "super") {
    // super::super::x walks up one module per `super`.
    let dir = ownsDir ? dirOf(fromDir) : fromDir;
    let rest = segments;
    while (rest[0] === "super") {
      dir = dirOf(dir);
      rest = rest.slice(1);
    }
    return tryModule(dir, rest);
  }
  return null;
}

/** The crate root is the nearest directory holding lib.rs or main.rs (src/, or e.g. crates/core/). */
function findCrateRoot(from: string, index: ResolverIndex): string | null {
  let dir = dirOf(from);
  while (true) {
    if (index.files.has(joinPath(dir, "lib.rs")) || index.files.has(joinPath(dir, "main.rs"))) return dir;
    if (dir === "") return null;
    dir = dirOf(dir);
  }
}

function resolveJvm(spec: string, index: ResolverIndex): string | null {
  // com.acme.billing.Invoice (or com.acme.billing.Invoice.Nested)
  const segments = spec.split(".");
  for (let n = segments.length; n >= 2; n--) {
    const suffix = segments.slice(0, n).join("/");
    for (const file of index.jvmByName.get(segments[n - 1]) ?? []) {
      const key = file.replace(/\.(java|kt)$/, "");
      if (key === suffix || key.endsWith(`/${suffix}`)) return file;
    }
  }
  return null;
}

// --- Path helpers ---

export function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}

export function joinPath(dir: string, rel: string): string {
  const out: string[] = dir ? dir.split("/") : [];
  for (const part of rel.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

function extensionOf(path: string): string {
  return path.match(/\.([a-zA-Z0-9]+)$/)?.[1]?.toLowerCase() ?? "";
}

function toList(value: string | null): string[] {
  return value ? [value] : [];
}

/** Every string inside a package.json "exports" value, in the order written. */
function stringLeaves(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringLeaves);
  if (value && typeof value === "object") return Object.values(value).flatMap(stringLeaves);
  return [];
}
