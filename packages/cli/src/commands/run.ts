import { readFile } from 'node:fs/promises'
import { join, matchesGlob, resolve } from 'node:path'
import type {
  ImpactReport,
  ModuleGraph,
  ModuleGraphReader,
  ModuleSelection,
  ProcessRunner,
  ProjectConfig,
} from '@aqf/core'
import {
  createGradleModuleGraphReader,
  createSwiftPackageGraphReader,
  selectModules,
} from '@aqf/impact'
import {
  createProcessRunner,
  filterSteps,
  planMutation,
  planRun,
  stepWorkspaces,
  type RunMode,
  type Step,
} from '@aqf/runner'
import { loadQaConfig } from '../config.ts'
import { readImpactReport } from './impact.ts'
import type { CommandResult } from './req-lint.ts'

export interface RunOptions {
  cwd: string
  kind: 'unit' | 'e2e' | 'mutation'
  impact: string
  mode: RunMode
  /** Mutation only: `changed` files of the PR, or `all`. */
  scope?: 'changed' | 'all'
  /**
   * Which projects to run: `npm` (the npm workspaces) and/or platforms of qa.config `projects`
   * (`android`, `ios`, …). Unset = everything. Lets each CI job run only what its runner can build.
   */
  platforms?: readonly string[]
  /**
   * Only these workspaces (repository-relative dirs, npm or qa.config `projects`): one CI matrix
   * job per workspace. Unknown names are an error.
   */
  workspaces?: readonly string[]
  /** Print the workspaces the plan runs in as a JSON array (a CI matrix) and run nothing. */
  listWorkspaces?: boolean
  /** Print the plan (`N step(s)` and the steps) without running anything. */
  dryRun?: boolean
  runner?: ProcessRunner
}

/** Workspace → `mutate` globs from each `stryker.config.json` listed in the impact report. */
export async function strykerTargets(cwd: string, dirs: readonly string[]) {
  const targets = new Map<string, string[]>()
  for (const dir of dirs) {
    try {
      const config = JSON.parse(await readFile(join(cwd, dir, 'stryker.config.json'), 'utf8')) as {
        mutate?: string[]
      }
      if (config.mutate?.length) targets.set(dir, config.mutate)
    } catch {
      // No Stryker config: the workspace is not mutation tested.
    }
  }
  return targets
}

export interface DeclaredContext {
  /** Module graph per project dir (projects with `modules`); an Error means it could not be read. */
  graphs?: ReadonlyMap<string, ModuleGraph | Error>
  /** `impact.ignore` globs (repository-relative): such changes select nothing (docs, …). */
  ignore?: readonly string[]
}

/**
 * Commands of the projects declared in qa.config. A project runs always in shadow mode (or with
 * mutation scope `all`) and for a fail-safe full run, otherwise only when a non-ignored changed
 * file is inside it. With `modules`, `{modules}` expands to the tasks of the affected modules and
 * `modules.triggers` limit the other commands (docs/multiplatform.md §4.3). `{tests}` is removed.
 */
export function declaredSteps(
  projects: readonly ProjectConfig[],
  report: ImpactReport,
  options: Pick<RunOptions, 'kind' | 'mode' | 'scope'>,
  context: DeclaredContext = {},
): Step[] {
  const { kind } = options
  const ignored = (path: string) => (context.ignore ?? []).some((g) => matchesGlob(path, g))
  const runAll = kind === 'mutation' ? options.scope === 'all' : options.mode === 'shadow'
  const fullRun = report.fullRunReasons.length > 0
  const steps: Step[] = []

  for (const project of projects) {
    const command = project.commands[kind]
    if (command === undefined) continue
    const inside = (path?: string) =>
      path !== undefined && path.startsWith(`${project.dir}/`) && !ignored(path)
    const changes = report.changedFiles
      .filter((f) => inside(f.path) || inside(f.oldPath))
      .map((f) => {
        const local = (path: string) => path.slice(project.dir.length + 1)
        return {
          path: local(inside(f.path) ? f.path : (f.oldPath as string)),
          ...(inside(f.path) && inside(f.oldPath) ? { oldPath: local(f.oldPath as string) } : {}),
        }
      })
    if (!runAll && !fullRun && changes.length === 0) continue

    let text = command.replaceAll('{tests}', '')
    let scope = ''
    if (project.modules) {
      const graph = context.graphs?.get(project.dir)
      const selection: ModuleSelection =
        runAll || fullRun
          ? { all: true, reason: 'full run' }
          : graph === undefined || graph instanceof Error
            ? { all: true, reason: `module graph unavailable (${graph?.message ?? 'not read'})` }
            : selectModules(graph, changes, project.tests, matchesGlob)
      const tasks = project.modules.tasks
      if (text.includes('{modules}')) {
        const names = selection.all ? Object.keys(tasks) : selection.modules
        const fragments = [...names].sort().flatMap((name) => tasks[name]?.[kind] ?? [])
        if (fragments.length === 0) continue
        text = text.replaceAll('{modules}', fragments.join(' '))
      } else {
        const triggers = project.modules.triggers[kind]
        if (triggers && !selection.all && !selection.modules.some((m) => triggers.includes(m))) {
          continue
        }
      }
      scope = selection.all ? ' [all modules]' : ` [${selection.modules.join(' ')}]`
    }
    steps.push({
      command: 'sh',
      args: ['-c', text.replace(/\s+/g, ' ').trim()],
      cwd: project.dir,
      label: `${kind}: ${project.dir} (${project.platform})${scope}`,
    })
  }
  return steps
}

/** Module graphs of the projects that declare `modules`; read errors become values. */
export async function readModuleGraphs(
  cwd: string,
  projects: readonly ProjectConfig[],
  readers: readonly ModuleGraphReader[] = [
    createGradleModuleGraphReader(),
    createSwiftPackageGraphReader(),
  ],
): Promise<Map<string, ModuleGraph | Error>> {
  const graphs = new Map<string, ModuleGraph | Error>()
  for (const project of projects) {
    const reader = readers.find((r) => r.kind === project.modules?.graph)
    if (!reader) continue
    try {
      graphs.set(project.dir, await reader.read(join(cwd, project.dir)))
    } catch (error) {
      graphs.set(project.dir, error instanceof Error ? error : new Error(String(error)))
    }
  }
  return graphs
}

/** `qa run unit|e2e` — runs tests according to an impact report. */
export async function runTests(options: RunOptions): Promise<CommandResult> {
  const report = await readImpactReport(options.cwd, options.impact)
  const wants = (platform: string) => !options.platforms || options.platforms.includes(platform)
  const steps: Step[] = []
  if (!wants('npm')) {
    // Only the declared projects below.
  } else if (options.kind === 'mutation') {
    const dirs = report.unit.projects.map((p) => p.dir)
    steps.push(
      ...planMutation(report, {
        scope: options.scope ?? 'changed',
        mutate: await strykerTargets(options.cwd, dirs),
        matches: matchesGlob,
      }),
    )
  } else {
    steps.push(...planRun(report, options.kind, options.mode))
  }
  const config = await loadQaConfig(options.cwd)
  const projects = config.projects.filter((p) => wants(p.platform))
  const graphs = await readModuleGraphs(options.cwd, projects)
  steps.push(...declaredSteps(projects, report, options, { graphs, ignore: config.impact.ignore }))
  const npmDirs = [
    ...new Set([...report.unit.projects, ...report.e2e.projects].map((p) => p.dir)),
  ]
  const known = { npm: npmDirs, all: [...npmDirs, ...config.projects.map((p) => p.dir)] }
  if (options.workspaces) {
    try {
      const narrowed = filterSteps(steps, options.workspaces, known)
      steps.splice(0, steps.length, ...narrowed)
    } catch (error) {
      return { exitCode: 1, stdout: `${(error as Error).message}\n` }
    }
  }
  if (options.listWorkspaces) {
    return { exitCode: 0, stdout: `${JSON.stringify(stepWorkspaces(steps, known.npm))}\n` }
  }
  const runner = options.runner ?? createProcessRunner()
  const mode =
    options.kind === 'mutation' ? `${options.scope ?? 'changed'} scope` : `${options.mode} mode`
  const lines = [`${options.kind}: ${mode}, ${steps.length} step(s)`]
  let exitCode = 0

  if (options.dryRun) {
    lines.push(...steps.map((step) => `- ${step.label}: ${step.command} ${step.args.join(' ')}`))
    return { exitCode: 0, stdout: `${lines.join('\n')}\n` }
  }

  for (const step of steps) {
    process.stdout.write(`\n▶ ${step.label}: ${step.command} ${step.args.join(' ')}\n`)
    const code = await runner.run(step.command, step.args, { cwd: resolve(options.cwd, step.cwd) })
    lines.push(`${code === 0 ? '✔' : '✖'} ${step.label} (exit ${code})`)
    if (code !== 0) exitCode = code
  }
  if (steps.length === 0) lines.push('nothing selected by the impact analysis')

  return { exitCode, stdout: `${lines.join('\n')}\n` }
}
