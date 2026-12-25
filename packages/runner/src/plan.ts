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

export interface KnownWorkspaces {
  /** npm workspaces (the root step of a shadow unit run is split over these). */
  npm: readonly string[]
  /** Every workspace a step may run in: npm workspaces and qa.config `projects` dirs. */
  all: readonly string[]
}

/** The root step (`cwd: '.'`, e.g. shadow `npm run test:unit`) as one step per npm workspace. */
function expandRoot(step: Step, npm: readonly string[]): Step[] {
  if (step.cwd !== '.') return [step]
  const kind = step.label.split(':')[0] ?? 'run'
  return npm.map((dir) => ({ ...step, cwd: dir, label: `${kind}: ${dir} (all)` }))
}

/**
 * Narrows a plan to some workspaces, so CI can run one matrix job per workspace (`qa run
 * --workspace`). Order stays the plan's. A selected workspace with nothing planned gives no step;
 * a name that is not a workspace is an error (a typo would otherwise run nothing and pass).
 */
export function filterSteps(
  steps: readonly Step[],
  workspaces: readonly string[],
  known: KnownWorkspaces,
): Step[] {
  const unknown = workspaces.filter((w) => !known.all.includes(w))
  if (unknown.length > 0) {
    throw new Error(`unknown workspace ${unknown.join(', ')} (known: ${known.all.join(', ')})`)
  }
  return steps
    .flatMap((step) => expandRoot(step, known.npm))
    .filter((step) => workspaces.includes(step.cwd))
}

/** The workspaces a plan runs in, in plan order and once each (`qa run --list-workspaces`). */
export function stepWorkspaces(steps: readonly Step[], npm: readonly string[]): string[] {
  return [...new Set(steps.flatMap((step) => expandRoot(step, npm)).map((step) => step.cwd))]
}
