"""
Reference import graph for Python, used by the Repo Doctor benchmark.

Independent of Repo Doctor's regex extractor: imports come from Python's own parser (ast),
including imports nested in functions, try blocks and `if TYPE_CHECKING:`.

Resolution follows the interpreter's rules for a checkout whose import roots are the repo
root and, when present, src/ and lib/:
  import a.b.c        -> the module a.b.c (the most specific module named)
Import roots also include installable sub-projects (pyproject.toml / setup.py) and, for a
file outside any package, its own directory (script and pytest semantics).
  from X import y     -> the module X, plus X.y when y is itself a module
  from . import y     -> relative to the file's package
Only edges to files inside the repository are reported.

Reads {"root": str, "files": [repo-relative .py paths], "allPaths": [...]} on stdin and
writes {"edges": {file: [targets]}, "syntaxErrors": [files]} on stdout.
"""
import ast
import json
import os
import sys


def main():
    request = json.load(sys.stdin)
    root = request["root"]
    all_paths = set(request["allPaths"])
    # Import roots: the checkout, src/ and lib/, and every installable sub-project
    # (a directory with pyproject.toml or setup.py) together with its own src/.
    roots = [r for r in ("", "src", "lib") if r == "" or os.path.isdir(os.path.join(root, r))]
    for path in all_paths:
        name = os.path.basename(path)
        if name in ("pyproject.toml", "setup.py"):
            project = os.path.dirname(path)
            for candidate in (project, f"{project}/src" if project else "src"):
                if candidate not in roots and (candidate == project or os.path.isdir(os.path.join(root, candidate))):
                    roots.append(candidate)

    def module_file(base_dir, dotted):
        rel = dotted.replace(".", "/") if dotted else ""
        candidates = [f"{rel}.py", f"{rel}/__init__.py"] if rel else ["__init__.py"]
        for candidate in candidates:
            path = f"{base_dir}/{candidate}" if base_dir else candidate
            if path in all_paths:
                return path
        return None

    def absolute(dotted, script_dir=None):
        # A file run as a script, or a test collected by pytest from a directory that is
        # not a package, also sees its own directory first.
        for r in ([script_dir] if script_dir is not None else []) + roots:
            found = module_file(r, dotted)
            if found:
                return found
        return None

    edges, syntax_errors = {}, []
    for path in request["files"]:
        try:
            with open(os.path.join(root, path), encoding="utf-8", errors="replace") as handle:
                tree = ast.parse(handle.read(), filename=path)
        except (SyntaxError, ValueError):
            syntax_errors.append(path)
            continue

        package_dir = os.path.dirname(path).replace("\\", "/")
        is_package = (f"{package_dir}/__init__.py" if package_dir else "__init__.py") in all_paths
        script_dir = None if is_package else package_dir
        absolute_here = lambda dotted: absolute(dotted, script_dir)
        targets = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    found = absolute_here(alias.name)
                    if found:
                        targets.add(found)
            elif isinstance(node, ast.ImportFrom):
                if node.level:
                    base = package_dir
                    for _ in range(node.level - 1):
                        base = os.path.dirname(base).replace("\\", "/")
                    resolve = lambda dotted, base=base: module_file(base, dotted)
                else:
                    resolve = absolute_here
                module = node.module or ""
                found = resolve(module)
                if found:
                    targets.add(found)
                for alias in node.names:
                    if alias.name == "*":
                        continue
                    sub = resolve(f"{module}.{alias.name}" if module else alias.name)
                    if sub:
                        targets.add(sub)
        targets.discard(path)
        edges[path] = sorted(targets)

    json.dump({"edges": edges, "syntaxErrors": syntax_errors}, sys.stdout)


if __name__ == "__main__":
    main()
