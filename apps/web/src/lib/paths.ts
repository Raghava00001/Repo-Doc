/** The same file rules as the API (apps/api/src/services/risk.ts). */

export function isTestPath(path: string): boolean {
  return /(\.(test|spec)\.|_test\.(go|py)$|(^|\/)test_[^/]+\.py$|__tests__|(^|\/)tests?\/)/i.test(path) || /Tests?\.(java|kt|cs)$/.test(path);
}

export function isSourceFile(path: string): boolean {
  return /\.(ts|tsx|js|jsx|mjs|cjs|py|java|kt|go|rs|rb|php|cs)$/.test(path) && !/(^|\/)(node_modules|dist|build|coverage|vendor|target)\//.test(path);
}
