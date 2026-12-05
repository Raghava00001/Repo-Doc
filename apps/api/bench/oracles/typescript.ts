import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import ts from "typescript";

/**
 * Reference import graph for TypeScript/JavaScript: the TypeScript compiler's own import
 * parser (a full syntax tree: import/export declarations including `export * as ns from`,
 * `import x = require()`, require() and dynamic import() calls, and import() types) and its
 * module resolver (ts.resolveModuleName), configured from each file's nearest
 * tsconfig/jsconfig, so `paths`, `baseUrl` and `.js -> .ts` mapping follow the compiler.
 *
 * Dependencies are not installed, so a bare specifier the compiler cannot resolve may be
 * a workspace package. Those specifiers are reported as `unjudged` rather than guessed.
 */
export function typescriptReference(root: string, files: string[], allPaths: Set<string>) {
  const optionsCache = new Map<string, ts.CompilerOptions>();
  const edges = new Map<string, Set<string>>();
  const unjudged = new Map<string, Set<string>>();

  for (const file of files) {
    const absolute = join(root, file);
    const options = compilerOptionsFor(root, dirname(absolute), optionsCache);
    const targets = new Set<string>();
    for (const spec of moduleSpecifiers(absolute)) {
      const resolved = ts.resolveModuleName(spec, absolute, options, ts.sys).resolvedModule;
      const rel = resolved ? relative(root, resolved.resolvedFileName).replace(/\\/g, "/") : null;
      const inRepo = rel !== null && !rel.startsWith("..") && !rel.includes("node_modules/") && allPaths.has(rel);
      if (inRepo) {
        if (rel !== file) targets.add(rel);
      } else if (!spec.startsWith(".") && !spec.startsWith("/")) {
        // Unresolved, or resolved to a file outside the checkout (a build output, a global
        // install): the compiler cannot say which source file this package name maps to.
        if (!unjudged.has(file)) unjudged.set(file, new Set());
        unjudged.get(file)!.add(spec);
      }
    }
    edges.set(file, targets);
  }
  return { edges, unjudged };
}

function compilerOptionsFor(root: string, dir: string, cache: Map<string, ts.CompilerOptions>): ts.CompilerOptions {
  let current = dir;
  while (true) {
    for (const name of ["tsconfig.json", "jsconfig.json"]) {
      const configPath = join(current, name);
      if (existsSync(configPath)) {
        if (!cache.has(configPath)) cache.set(configPath, withDefaults(parseConfig(configPath)));
        return cache.get(configPath)!;
      }
    }
    if (current === root || dirname(current) === current) break;
    current = dirname(current);
  }
  return withDefaults({});
}

function parseConfig(configPath: string): ts.CompilerOptions {
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error) return {};
  return ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(configPath)).options;
}

function withDefaults(options: ts.CompilerOptions): ts.CompilerOptions {
  const resolution = options.moduleResolution;
  const modern = resolution === ts.ModuleResolutionKind.Node16 || resolution === ts.ModuleResolutionKind.NodeNext || resolution === ts.ModuleResolutionKind.Bundler;
  return {
    ...options,
    allowJs: true,
    resolveJsonModule: false,
    ...(modern ? {} : { moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext })
  };
}

/** Module specifiers from the compiler's syntax tree, so syntax inside strings or comments never counts. */
function moduleSpecifiers(absolute: string): string[] {
  const kind = /\.(tsx|jsx)$/.test(absolute) ? ts.ScriptKind.TSX : /\.(js|mjs|cjs)$/.test(absolute) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const source = ts.createSourceFile(absolute, readFileSync(absolute, "utf8"), ts.ScriptTarget.Latest, false, kind);
  const specs = new Set<string>();
  const literal = (node: ts.Node | undefined) => {
    if (node && ts.isStringLiteralLike(node)) specs.add(node.text);
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) literal(node.moduleSpecifier);
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) literal(node.moduleReference.expression);
    else if (ts.isCallExpression(node) && node.arguments.length === 1) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === "require")) literal(node.arguments[0]);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) literal(node.argument.literal);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...specs];
}
