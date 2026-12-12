import { resolve } from 'node:path'
import type { ProcessRunner } from '@aqf/core'
import { createProcessRunner, planRun, type RunMode } from '@aqf/runner'
import { readImpactReport } from './impact.ts'
import type { CommandResult } from './req-lint.ts'

export interface RunOptions {
  cwd: string
  kind: 'unit' | 'e2e'
  impact: string
  mode: RunMode
  runner?: ProcessRunner
}

/** `qa run unit|e2e` — runs tests according to an impact report. */
export async function runTests(options: RunOptions): Promise<CommandResult> {
  const report = await readImpactReport(options.cwd, options.impact)
  const steps = planRun(report, options.kind, options.mode)
  const runner = options.runner ?? createProcessRunner()
  const lines = [`${options.kind}: ${options.mode} mode, ${steps.length} step(s)`]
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
