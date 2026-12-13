import { readFile } from 'node:fs/promises'
import { join, matchesGlob, resolve } from 'node:path'
import type { ImpactReport, ProcessRunner, ProjectConfig } from '@aqf/core'
import { createProcessRunner, planMutation, planRun, type RunMode, type Step } from '@aqf/runner'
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

/**
 * Commands of the projects declared in qa.config. Until module-level impact analysis exists
 * (Phase 11+), a project runs whole: always in shadow mode or for a full run, otherwise only
 * when a changed file is inside it. `{tests}` is removed (= run everything).
 */
export function declaredSteps(
  projects: readonly ProjectConfig[],
  report: ImpactReport,
  options: Pick<RunOptions, 'kind' | 'mode' | 'scope'>,
): Step[] {
  const changedIn = (dir: string) =>
    report.fullRunReasons.length > 0 ||
    report.changedFiles.some(
      (f) => f.path.startsWith(`${dir}/`) || f.oldPath?.startsWith(`${dir}/`),
    )
  const runAll = options.kind === 'mutation' ? options.scope === 'all' : options.mode === 'shadow'
  return projects
    .filter((p) => p.commands[options.kind] !== undefined && (runAll || changedIn(p.dir)))
    .map((p) => ({
      command: 'sh',
      args: ['-c', (p.commands[options.kind] as string).replaceAll('{tests}', '').trim()],
      cwd: p.dir,
      label: `${options.kind}: ${p.dir} (${p.platform})`,
    }))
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
  const projects = (await loadQaConfig(options.cwd)).projects.filter((p) => wants(p.platform))
  steps.push(...declaredSteps(projects, report, options))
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
