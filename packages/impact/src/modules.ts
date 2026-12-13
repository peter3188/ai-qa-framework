import type { ModuleGraph, ModuleSelection, ProjectModule } from '@aqf/core'

export interface ModuleChange {
  /** Project-relative path. */
  path: string
  /** Project-relative previous path of a rename/move, when it was inside the project. */
  oldPath?: string
}

/**
 * Modules a change affects (docs/multiplatform.md §4.3):
 * - a source change in module X → X and every module that depends on X (transitively);
 * - a test-only change (`testGlobs`) in X → X only: other modules cannot see test code;
 * - build configuration (`graph.buildFiles`) or a file outside every module → all modules.
 */
export function selectModules(
  graph: ModuleGraph,
  changes: readonly ModuleChange[],
  testGlobs: readonly string[],
  matches: (path: string, glob: string) => boolean,
): ModuleSelection {
  // Longest folder first, so `feature/login/x` belongs to `:feature:login`, not `:feature`.
  const byDir = [...graph.modules].sort((a, b) => b.dir.length - a.dir.length)
  const moduleOf = (path: string): ProjectModule | undefined =>
    byDir.find((m) => m.dir !== '' && path.startsWith(`${m.dir}/`))

  const sources = new Set<string>()
  const testsOnly = new Set<string>()
  for (const change of changes) {
    for (const path of [change.path, change.oldPath].filter((p): p is string => p !== undefined)) {
      if (graph.buildFiles.some((glob) => matches(path, glob))) {
        return { all: true, reason: `${path}: build configuration` }
      }
      const module = moduleOf(path)
      if (!module) return { all: true, reason: `${path}: outside every module` }
      if (testGlobs.some((glob) => matches(path, glob))) testsOnly.add(module.path)
      else sources.add(module.path)
    }
  }

  const dependents = new Map<string, string[]>()
  for (const module of graph.modules) {
    for (const dep of module.dependsOn) {
      dependents.set(dep, [...(dependents.get(dep) ?? []), module.path])
    }
  }
  const affected = new Set(testsOnly)
  const seen = new Set<string>()
  const queue = [...sources]
  while (queue.length > 0) {
    const path = queue.shift() as string
    if (seen.has(path)) continue
    seen.add(path)
    affected.add(path)
    queue.push(...(dependents.get(path) ?? []))
  }
  return { all: false, modules: [...affected].sort() }
}
