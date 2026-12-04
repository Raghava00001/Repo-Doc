import type { NormalizedRepoModel } from "@repo-doctor/shared";
import { buildDependencyGraph, type DependencyGraph } from "./impact.js";
import { buildFileSignals, type FileSignal } from "./risk.js";

export interface PreparedIndex {
  model: NormalizedRepoModel;
  filePaths: Set<string>;
  graph: DependencyGraph;
  signals: FileSignal[];
}

/**
 * Impact lookups used to rebuild the dependency graph on every click. A repo index is
 * immutable once written, so its graph can be built once and reused. Small LRU kept in
 * process memory (graphs hold Maps and Sets, which don't serialize to Redis cleanly).
 */
const MAX_ENTRIES = 20;
const entries = new Map<string, PreparedIndex>();

export function getPreparedIndex(indexId: string, load: () => NormalizedRepoModel): PreparedIndex {
  const hit = entries.get(indexId);
  if (hit) {
    // Refresh recency.
    entries.delete(indexId);
    entries.set(indexId, hit);
    return hit;
  }

  const model = load();
  const prepared: PreparedIndex = {
    model,
    filePaths: new Set(model.files.map((file) => file.path)),
    graph: buildDependencyGraph(model),
    signals: buildFileSignals(model)
  };
  entries.set(indexId, prepared);
  if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  return prepared;
}

export function clearGraphCache() {
  entries.clear();
}
