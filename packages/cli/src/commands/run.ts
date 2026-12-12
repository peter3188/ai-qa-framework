import { readFile } from 'node:fs/promises'
import { join, matchesGlob, resolve } from 'node:path'
import type { ProcessRunner } from '@aqf/core'
import { createProcessRunner, planMutation, planRun, type RunMode, type Step } from '@aqf/runner'
import { readImpactReport } from './impact.ts'
import type { CommandResult } from './req-lint.ts'

export interface RunOptions {
  cwd: string
  kind: 'unit' | 'e2e' | 'mutation'
  impact: string
  mode: RunMode
  /** Mutation only: `changed` files of the PR, or `all`. */
  scope?: 'changed' | 'all'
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

/** `qa run unit|e2e` — runs tests according to an impact report. */
export async function runTests(options: RunOptions): Promise<CommandResult> {
  const report = await readImpactReport(options.cwd, options.impact)
  let steps: Step[]
  if (options.kind === 'mutation') {
    const dirs = report.unit.projects.map((p) => p.dir)
    steps = planMutation(report, {
      scope: options.scope ?? 'changed',
      mutate: await strykerTargets(options.cwd, dirs),
      matches: matchesGlob,
    })
  } else {
    steps = planRun(report, options.kind, options.mode)
  }
  const runner = options.runner ?? createProcessRunner()
  const mode =
    options.kind === 'mutation' ? `${options.scope ?? 'changed'} scope` : `${options.mode} mode`
  const lines = [`${options.kind}: ${mode}, ${steps.length} step(s)`]
  let exitCode = 0

  for (const step of steps) {
    process.stdout.write(`\n▶ ${step.label}: ${step.command} ${step.args.join(' ')}\n`)
    const code = await runner.run(step.command, step.args, { cwd: resolve(options.cwd, step.cwd) })
    lines.push(`${code === 0 ? '✔' : '✖'} ${step.label} (exit ${code})`)
    if (code !== 0) exitCode = code
  }
  if (steps.length === 0) lines.push('nothing selected by the impact analysis')

  return { exitCode, stdout: `${lines.join('\n')}\n` }
}
