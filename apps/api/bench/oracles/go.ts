import { execFileSync } from "node:child_process";
import { relative } from "node:path";

interface GoPackage {
  Dir: string;
  ImportPath: string;
  Imports?: string[];
  TestImports?: string[];
  XTestImports?: string[];
}

/**
 * Reference package graph for Go: `go list -e -json ./...` run offline in the checkout.
 * The go tool parses import blocks and applies build constraints itself. Go imports whole
 * packages, so the comparison is between package directories, not files.
 */
export function goReference(root: string): Map<string, Set<string>> {
  const output = execFileSync("go", ["list", "-e", "-json", "./..."], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, GOFLAGS: "-mod=mod", GOWORK: "off", GOTOOLCHAIN: "local" },
    stdio: ["ignore", "pipe", "ignore"]
  });
  const packages: GoPackage[] = JSON.parse(`[${output.trim().replace(/\}\s*\{/g, "},{")}]`);
  const dirByImport = new Map(packages.map((pkg) => [pkg.ImportPath, relative(root, pkg.Dir).replace(/\\/g, "/")]));

  const edges = new Map<string, Set<string>>();
  for (const pkg of packages) {
    const from = dirByImport.get(pkg.ImportPath)!;
    const targets = new Set<string>();
    for (const spec of [...(pkg.Imports ?? []), ...(pkg.TestImports ?? []), ...(pkg.XTestImports ?? [])]) {
      const to = dirByImport.get(spec);
      if (to !== undefined && to !== from) targets.add(to);
    }
    edges.set(from, targets);
  }
  return edges;
}
