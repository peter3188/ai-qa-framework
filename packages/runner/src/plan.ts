import type { ImpactReport } from '@aqf/core'

export type RunMode = 'shadow' | 'enforce'

export interface Step {
  command: string
  args: string[]
  /** Repository-relative working directory. */
  cwd: string
  label: string
}

/**
 * Turns an impact report into commands.
 * - shadow: run everything (the selection is only measured, see `qa impact verify`)
 * - enforce: run only what the selection kept
 */
export function planRun(report: ImpactReport, kind: 'unit' | 'e2e', mode: RunMode): Step[] {
  if (kind === 'unit') {
    if (mode === 'shadow') {
      return [
        { command: 'npm', args: ['run', 'test:unit'], cwd: '.', label: 'unit: all workspaces' },
      ]
    }
    return report.unit.projects.flatMap((p): Step[] => {
      if (p.mode === 'none') return []
      if (p.mode === 'all') {
        return [
          { command: 'npm', args: ['run', 'test:unit'], cwd: p.dir, label: `unit: ${p.dir} (all)` },
        ]
      }
      return [
        {
          command: 'npx',
          args: ['vitest', 'run', '--coverage', ...p.tests],
          cwd: p.dir,
          label: `unit: ${p.dir} (${p.tests.length} file(s))`,
        },
      ]
    })
  }

  return report.e2e.projects.flatMap((p): Step[] => {
    if (mode === 'shadow' || p.mode === 'all') {
      return [
        { command: 'npm', args: ['run', 'test:e2e'], cwd: p.dir, label: `e2e: ${p.dir} (all)` },
      ]
    }
    if (p.mode === 'none') return []
    return [
      {
        command: 'npx',
        args: ['playwright', 'test', ...p.specs],
        cwd: p.dir,
        label: `e2e: ${p.dir} (${p.specs.length} spec(s))`,
      },
    ]
  })
}

export interface MutationPlanOptions {
  /** `changed`: only files changed in the PR (fast). `all`: every file Stryker mutates. */
  scope: 'changed' | 'all'
  /** Workspace → Stryker `mutate` globs (relative to the workspace). Workspaces without one are skipped. */
  mutate: ReadonlyMap<string, readonly string[]>
  /** `path.matchesGlob`, injected to keep this module pure. */
  matches: (path: string, glob: string) => boolean
}

/** Stryker runs per workspace; in `changed` scope only for changed files that Stryker would mutate. */
export function planMutation(report: ImpactReport, options: MutationPlanOptions): Step[] {
  const changed = report.changedFiles.filter((f) => f.status !== 'deleted').map((f) => f.path)
  return [...options.mutate.entries()].flatMap(([dir, globs]): Step[] => {
    if (options.scope === 'all') {
      return [
        { command: 'npx', args: ['stryker', 'run'], cwd: dir, label: `mutation: ${dir} (all)` },
      ]
    }
    const include = globs.filter((g) => !g.startsWith('!'))
    const exclude = globs.filter((g) => g.startsWith('!')).map((g) => g.slice(1))
    const files = changed
      .filter((path) => path.startsWith(`${dir}/`))
      .map((path) => path.slice(dir.length + 1))
      .filter((file) => include.some((g) => options.matches(file, g)))
      .filter((file) => !exclude.some((g) => options.matches(file, g)))
    if (files.length === 0) return []
    return [
      {
        command: 'npx',
        args: ['stryker', 'run', '--mutate', files.join(',')],
        cwd: dir,
        label: `mutation: ${dir} (${files.length} changed file(s))`,
      },
    ]
  })
}
