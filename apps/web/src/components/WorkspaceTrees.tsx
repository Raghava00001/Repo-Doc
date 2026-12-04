import React, { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileCode,
  Folder,
  FolderOpen,
  GitCommit,
  GitMerge,
  Layers,
  Star,
  Layers2,
  Info
} from "lucide-react";
import type { RepoFile, DependencyManifest, ArchitectureExplanation, FragileModule } from "@repo-doctor/shared";

interface WorkspaceTreesProps {
  files: RepoFile[];
  manifests: DependencyManifest[];
  /** Parsed imports (file -> files it imports). Without it the view estimates coupling from names. */
  importGraph?: Record<string, string[]> | null;
  architecture: ArchitectureExplanation;
  fragileModules: FragileModule[];
  entryPoints: string[];
  activeFile: string | null;
  onFileClick: (filePath: string) => void;
}

interface FolderNode {
  name: string;
  path: string;
  type: "file" | "folder";
  children?: Map<string, FolderNode>;
  isEntryPoint?: boolean;
  isManifest?: boolean;
  riskScore?: number;
}

export function WorkspaceTrees({
  files,
  manifests: _manifests,
  importGraph,
  architecture,
  fragileModules,
  entryPoints,
  activeFile,
  onFileClick
}: WorkspaceTreesProps) {
  const [activeTab, setActiveTab] = useState<"repo" | "domain" | "dependency">("repo");
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set());

  // Heuristic filter for source files
  const isSourceFile = (path: string) =>
    /\.(ts|tsx|js|jsx|py|java|go|rs|rb|php|cs|sql)$/.test(path) &&
    !/node_modules|dist|build|coverage|vendor/.test(path);

  // 1. Build Collapsible Repository Folder Tree
  const { folderTree, allFolderPaths } = useMemo(() => {
    const root: FolderNode = { name: "root", path: "", type: "folder", children: new Map() };
    const folderPathsList = new Set<string>();

    for (const file of files) {
      const parts = file.path.split("/");
      let current = root;
      let currentPath = "";

      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        currentPath = currentPath ? `${currentPath}/${part}` : part;
        const isLast = i === parts.length - 1;

        if (!isLast) {
          folderPathsList.add(currentPath);
        }

        if (!current.children) {
          current.children = new Map();
        }

        if (!current.children.has(part)) {
          const node: FolderNode = {
            name: part,
            path: currentPath,
            type: isLast ? "file" : "folder"
          };
          if (isLast) {
            node.isEntryPoint = entryPoints.includes(currentPath);
            node.isManifest = /(package\.json|requirements\.txt|go\.mod|pom\.xml|Cargo\.toml)$/.test(part);
            const fragile = fragileModules.find((m) => m.path === currentPath);
            if (fragile) {
              node.riskScore = fragile.risk;
            }
          }
          current.children.set(part, node);
        }
        current = current.children.get(part)!;
      }
    }
    return { folderTree: root, allFolderPaths: folderPathsList };
  }, [files, entryPoints, fragileModules]);

  // 2. Build Collapsible Dependency Tree Map
  const dependencyMap = useMemo(() => {
    const map = new Map<string, { imports: string[]; importedBy: string[] }>();
    const sourcePaths = files.map((f) => f.path).filter(isSourceFile);

    for (const path of sourcePaths) {
      map.set(path, { imports: [], importedBy: [] });
    }

    // Real parsed imports from the backend when available.
    if (importGraph) {
      for (const [from, targets] of Object.entries(importGraph)) {
        if (!map.has(from)) map.set(from, { imports: [], importedBy: [] });
        for (const to of targets) {
          if (!map.has(to)) map.set(to, { imports: [], importedBy: [] });
          map.get(from)!.imports.push(to);
          map.get(to)!.importedBy.push(from);
        }
      }
      return map;
    }

    // Otherwise (demo data, pre-1.1 indexes) estimate coupling from file names.
    const baseNames = sourcePaths.map((path) => {
      const name = path.split("/").pop()?.replace(/\.[^.]+$/, "").toLowerCase() ?? "";
      return { path, base: name };
    });

    for (const f1 of baseNames) {
      if (!f1.base || f1.base.length < 3) continue;
      for (const f2 of baseNames) {
        if (f1.path === f2.path) continue;
        if (f2.path.toLowerCase().includes(f1.base) && !f2.path.includes("test")) {
          map.get(f1.path)?.importedBy.push(f2.path);
          map.get(f2.path)?.imports.push(f1.path);
        }
      }
    }
    return map;
  }, [files, importGraph]);

  // Global Expand/Collapse helpers
  const handleExpandAll = () => {
    if (activeTab === "repo") {
      setExpandedPaths(new Set(allFolderPaths));
    } else if (activeTab === "domain") {
      const paths = new Set<string>();
      architecture.domains.forEach((d) => paths.add(`domain:${d.name}`));
      setExpandedPaths(paths);
    } else if (activeTab === "dependency") {
      const paths = new Set<string>();
      dependencyMap.forEach((_, path) => {
        paths.add(`dep:${path}`);
        paths.add(`dep:${path}:imports`);
        paths.add(`dep:${path}:importedBy`);
      });
      setExpandedPaths(paths);
    }
  };

  const handleCollapseAll = () => {
    setExpandedPaths(new Set());
  };

  const togglePath = (path: string) => {
    const next = new Set(expandedPaths);
    if (next.has(path)) {
      next.delete(path);
    } else {
      next.add(path);
    }
    setExpandedPaths(next);
  };

  // Helper to resolve CSS styling tone based on risk score
  const getRiskTone = (score?: number) => {
    if (score === undefined) return "healthy";
    if (score >= 75) return "critical";
    if (score >= 55) return "risky";
    if (score >= 35) return "watch";
    return "healthy";
  };

  // ----------------------------------------------------
  // RENDER COMPONENT METHODS
  // ----------------------------------------------------

  // Recursive folder tree rendering
  const renderRepoNode = (node: FolderNode, depth: number) => {
    const isExpanded = expandedPaths.has(node.path);
    const hasChildren = node.children && node.children.size > 0;
    const paddingLeft = `${depth * 16}px`;
    const tone = getRiskTone(node.riskScore);
    const isActive = activeFile === node.path;

    if (node.type === "folder") {
      return (
        <div key={node.path} className="tree-folder-group">
          <button
            className="tree-node-row folder-row"
            style={{ paddingLeft }}
            onClick={() => togglePath(node.path)}
            aria-expanded={isExpanded}
          >
            <span className="node-toggle-arrow">
              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </span>
            <span className="node-icon folder-icon">
              {isExpanded ? <FolderOpen size={15} /> : <Folder size={15} />}
            </span>
            <span className="node-name">{node.name}</span>
          </button>
          {isExpanded && hasChildren && (
            <div className="folder-children-container">
              {Array.from(node.children!.values())
                .sort((a, b) => {
                  if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
                  return a.name.localeCompare(b.name);
                })
                .map((child) => renderRepoNode(child, depth + 1))}
            </div>
          )}
        </div>
      );
    }

    return (
      <button
        key={node.path}
        className={`tree-node-row file-row ${isActive ? "active" : ""}`}
        style={{ paddingLeft }}
        onClick={() => onFileClick(node.path)}
        title={`Click to audit impact of ${node.name}`}
      >
        <span className="node-icon file-icon">
          <FileCode size={15} />
        </span>
        <span className="node-name">{node.name}</span>
        {node.isEntryPoint && (
          <span className="node-tag tag-entry" title="Codebase bootstrap entry point">
            <Star size={10} className="star-icon" /> entry
          </span>
        )}
        {node.isManifest && <span className="node-tag tag-manifest">pkg</span>}
        {node.riskScore !== undefined && (
          <span className={`risk-dot-indicator tone-${tone}`} title={`Technical Debt Risk: ${node.riskScore}/100`} />
        )}
      </button>
    );
  };

  // Render Domain grouping list
  const renderDomainTree = () => {
    if (!architecture.domains || architecture.domains.length === 0) {
      return <p className="tree-empty-state">No domain modules mapped for this repository.</p>;
    }

    return (
      <div className="domain-tree-container">
        {architecture.domains.map((domain) => {
          const pathKey = `domain:${domain.name}`;
          const isExpanded = expandedPaths.has(pathKey);
          const isActiveGroup = domain.files.some((f) => f === activeFile);

          return (
            <div key={domain.name} className={`domain-group-card ${isExpanded ? "expanded" : ""} ${isActiveGroup ? "has-active" : ""}`}>
              <button className="domain-group-header" onClick={() => togglePath(pathKey)}>
                <span className="node-toggle-arrow">
                  {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </span>
                <Layers2 size={16} className="domain-icon" />
                <div className="domain-header-info">
                  <strong>{domain.name}</strong>
                  <span>{domain.files.length} file{domain.files.length !== 1 ? "s" : ""}</span>
                </div>
                {domain.isEntryDomain && <span className="entry-badge">Entry</span>}
              </button>

              {isExpanded && (
                <div className="domain-group-body">
                  <p className="domain-purpose-desc">{domain.purpose}</p>
                  <div className="domain-files-list">
                    {domain.files.map((file) => {
                      const fileName = file.split("/").pop() ?? file;
                      const fragile = fragileModules.find((m) => m.path === file);
                      const tone = getRiskTone(fragile?.risk);
                      const isActive = activeFile === file;

                      return (
                        <button
                          key={file}
                          className={`domain-file-row ${isActive ? "active" : ""}`}
                          onClick={() => onFileClick(file)}
                          title={`Audit impact for ${file}`}
                        >
                          <FileCode size={13} />
                          <div className="file-row-details">
                            <span className="file-name-text">{fileName}</span>
                            <span className="file-path-text">{file}</span>
                          </div>
                          {entryPoints.includes(file) && <Star size={11} className="star-icon entry-star" />}
                          {fragile && (
                            <span className={`risk-badge risk-${tone}`}>
                              {fragile.risk}/100
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  // Render edge-based dependency paths collapsible list
  const renderDependencyTree = () => {
    const list = Array.from(dependencyMap.entries());
    if (list.length === 0) {
      return <p className="tree-empty-state">No source files detected to map dependency paths.</p>;
    }

    return (
      <div className="dependency-tree-container">
        <p className="dependency-source-note">
          {importGraph
            ? "Edges come from parsed import statements."
            : "Estimated from file names (demo data, or an index made before v1.1: re-index to see parsed imports)."}
        </p>
        {list.map(([filePath, deps]) => {
          const rootKey = `dep:${filePath}`;
          const importsKey = `dep:${filePath}:imports`;
          const importedByKey = `dep:${filePath}:importedBy`;

          const isRootExpanded = expandedPaths.has(rootKey);
          const isImportsExpanded = expandedPaths.has(importsKey);
          const isImportedByExpanded = expandedPaths.has(importedByKey);

          const fileName = filePath.split("/").pop() ?? filePath;
          const fragile = fragileModules.find((m) => m.path === filePath);
          const tone = getRiskTone(fragile?.risk);
          const isActive = activeFile === filePath;

          return (
            <div key={filePath} className={`dependency-file-card ${isRootExpanded ? "expanded" : ""} ${isActive ? "active-focus" : ""}`}>
              <button className="dependency-file-header" onClick={() => togglePath(rootKey)}>
                <span className="node-toggle-arrow">
                  {isRootExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </span>
                <span className="file-icon"><FileCode size={14} /></span>
                <div className="dependency-file-name-box">
                  <strong>{fileName}</strong>
                  <span>{filePath}</span>
                </div>
                {fragile && <span className={`risk-pill risk-${tone}`}>{fragile.risk}/100</span>}
              </button>

              {isRootExpanded && (
                <div className="dependency-file-branches">
                  {/* AUDIT COMMAND BUTTON */}
                  <button className="dep-audit-jump-btn" onClick={() => onFileClick(filePath)}>
                    <Info size={12} />
                    Audit File Change Impact
                  </button>

                  {/* IMPORTS BRANCH */}
                  <div className="dependency-branch">
                    <button className="branch-header" onClick={() => togglePath(importsKey)}>
                      <span className="node-toggle-arrow">
                        {isImportsExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      </span>
                      <GitMerge size={12} className="icon-imports" />
                      <span>Depends on ({deps.imports.length} files)</span>
                    </button>
                    {isImportsExpanded && (
                      <ul className="branch-list">
                        {deps.imports.length === 0 ? (
                          <li className="list-empty">No local source dependencies detected.</li>
                        ) : (
                          deps.imports.map((impPath) => (
                            <li key={impPath}>
                              <button className="branch-link-btn" onClick={() => onFileClick(impPath)}>
                                {impPath.split("/").pop()} <span>({impPath})</span>
                              </button>
                            </li>
                          ))
                        )}
                      </ul>
                    )}
                  </div>

                  {/* IMPORTED-BY BRANCH */}
                  <div className="dependency-branch">
                    <button className="branch-header" onClick={() => togglePath(importedByKey)}>
                      <span className="node-toggle-arrow">
                        {isImportedByExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      </span>
                      <GitCommit size={12} className="icon-imported-by" />
                      <span>Depended on by ({deps.importedBy.length} files)</span>
                    </button>
                    {isImportedByExpanded && (
                      <ul className="branch-list">
                        {deps.importedBy.length === 0 ? (
                          <li className="list-empty">No active dependents import this file.</li>
                        ) : (
                          deps.importedBy.map((impPath) => (
                            <li key={impPath}>
                              <button className="branch-link-btn" onClick={() => onFileClick(impPath)}>
                                {impPath.split("/").pop()} <span>({impPath})</span>
                              </button>
                            </li>
                          ))
                        )}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="workspace-trees-container" id="visualizer-trees">
      {/* Visualizer header */}
      <div className="trees-header">
        <div className="header-title">
          <Layers size={18} aria-hidden="true" />
          <div>
            <h3>Interactive Codebase Maps</h3>
            <p>Explore codebase directories, architectural boundaries, and import coupling</p>
          </div>
        </div>
        <div className="trees-controls">
          <button className="control-btn" onClick={handleExpandAll}>
            Expand All
          </button>
          <button className="control-btn" onClick={handleCollapseAll}>
            Collapse All
          </button>
        </div>
      </div>

      {/* Tabs list */}
      <div className="trees-tabs-bar" role="tablist">
        <button
          className={`tab-btn ${activeTab === "repo" ? "active" : ""}`}
          role="tab"
          aria-selected={activeTab === "repo"}
          onClick={() => {
            setActiveTab("repo");
            setExpandedPaths(new Set());
          }}
        >
          <Folder size={14} />
          <span>Repository Directory</span>
        </button>
        <button
          className={`tab-btn ${activeTab === "domain" ? "active" : ""}`}
          role="tab"
          aria-selected={activeTab === "domain"}
          onClick={() => {
            setActiveTab("domain");
            setExpandedPaths(new Set());
          }}
        >
          <Layers2 size={14} />
          <span>Domain Modules</span>
        </button>
        <button
          className={`tab-btn ${activeTab === "dependency" ? "active" : ""}`}
          role="tab"
          aria-selected={activeTab === "dependency"}
          onClick={() => {
            setActiveTab("dependency");
            setExpandedPaths(new Set());
          }}
        >
          <GitMerge size={14} />
          <span>Dependency Paths</span>
        </button>
      </div>

      {/* Dynamic trees viewport */}
      <div className="trees-viewport">
        {activeTab === "repo" && (
          <div className="repo-tree-viewport">
            {Array.from(folderTree.children?.values() ?? [])
              .sort((a, b) => {
                if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
                return a.name.localeCompare(b.name);
              })
              .map((node) => renderRepoNode(node, 0))}
          </div>
        )}
        {activeTab === "domain" && renderDomainTree()}
        {activeTab === "dependency" && renderDependencyTree()}
      </div>

      {/* Map Legend */}
      <div className="trees-legend-bar">
        <div className="legend-title">Legend:</div>
        <div className="legend-items">
          <span className="legend-item">
            <span className="risk-dot-indicator tone-healthy" /> Healthy File
          </span>
          <span className="legend-item">
            <span className="risk-dot-indicator tone-watch" /> Watch File
          </span>
          <span className="legend-item">
            <span className="risk-dot-indicator tone-risky" /> Risky File
          </span>
          <span className="legend-item">
            <span className="risk-dot-indicator tone-critical" /> Critical File
          </span>
          <span className="legend-item">
            <Star size={11} className="star-icon legend-star" /> Entry Point
          </span>
          <span className="legend-item">
            <span className="node-tag tag-manifest legend-tag">pkg</span> Manifest
          </span>
        </div>
      </div>
    </div>
  );
}
