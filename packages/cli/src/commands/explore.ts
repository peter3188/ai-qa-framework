import { appendFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  checkEnvironment,
  type BlackboxConfig,
  type BrowserDriver,
  type ExplorationRun,
  type ProcessRunner,
} from '@aqf/core'
import { createFileStore, explore, renderRunMarkdown, type Judge } from '@aqf/explore'
import { checkAll, findingKey, genericOracles, verdictOf } from '@aqf/oracle'
import { createProcessRunner } from '@aqf/runner'
import { loadQaConfig } from '../config.ts'
import type { CommandResult } from './req-lint.ts'

export interface ExploreRunOptions {
  cwd: string
  env: string
  /** Folder for runs; default qa.config `blackbox.runsDir`. */
  out?: string
  runId?: string
  maxSteps?: number
  summary?: string
  /** For tests: a driver instead of Playwright. */
  driver?: BrowserDriver
  runner?: ProcessRunner
  now?: () => Date
}

const refuse = (lines: string[]): CommandResult => ({
  exitCode: 1,
  stdout: `${lines.join('\n')}\n탐색을 시작하지 않았습니다.\n`,
})

function defaultRunId(now: Date): string {
  const stamp = now.toISOString().replaceAll(/[-:]/g, '').replace('T', '-').slice(0, 15)
  return `${stamp}-${Math.random().toString(36).slice(2, 6)}`
}

/** The Playwright driver is loaded only here, so the rest of the CLI never needs a browser. */
async function playwrightDriver(): Promise<BrowserDriver> {
  try {
    const { createPlaywrightDriver } = await import('@aqf/browser')
    return createPlaywrightDriver()
  } catch (error) {
    throw new Error(
      `브라우저 드라이버를 불러오지 못했습니다 (${(error as Error).message}). ` +
        '`npm i -D @playwright/test && npx playwright install chromium` 후 다시 실행하세요.',
      { cause: error },
    )
  }
}

/** The generic oracles and verdict rules of @aqf/oracle, wired for the explorer (ADR-023). */
export const genericJudge: Judge = {
  check: (input) => checkAll(genericOracles(), input),
  verdictOf: (result) => verdictOf(result),
  key: findingKey,
}

export interface ExplorationOptions {
  cwd: string
  config: BlackboxConfig
  env: string
  /** Folder for runs, relative to cwd. */
  out: string
  runId: string
  maxSteps?: number
  /** Charter permission for irreversible actions (mutable environments that are reset). */
  allowRisky?: boolean
  driver?: BrowserDriver
  runner: ProcessRunner
  now?: () => Date
}

export type ExplorationResult =
  { ok: true; run: ExplorationRun; dir: string } | { ok: false; reasons: string[] }

/**
 * One exploration of a declared environment: the safety check, the reset before and after, the
 * deterministic explorer with the generic oracles, and `report.md`. Shared by `run` and `eval`.
 */
export async function runExploration(options: ExplorationOptions): Promise<ExplorationResult> {
  const { config } = options
  const declared = config.environments.find((e) => e.name === options.env)
  if (!declared) {
    const names = config.environments.map((e) => e.name).join(', ') || '(없음)'
    return {
      ok: false,
      reasons: [
        `환경 "${options.env}" 이(가) qa.config blackbox.environments 에 없습니다. 선언된 환경: ${names}`,
      ],
    }
  }
  const check = checkEnvironment(declared, config)
  if (!check.ok) return { ok: false, reasons: check.reasons }
  const environment = check.environment
  if (!/^[\w-]+$/.test(options.runId)) {
    return { ok: false, reasons: [`run id must be letters, digits, _ or -: ${options.runId}`] }
  }

  const reset = async (when: string) => {
    if (!environment.resetCommand) return true
    const code = await options.runner.run('sh', ['-c', environment.resetCommand], {
      cwd: options.cwd,
    })
    if (code !== 0) process.stdout.write(`resetCommand (${when}) exit ${code}\n`)
    return code === 0
  }
  if (!(await reset('before'))) {
    return { ok: false, reasons: [`resetCommand 가 실패했습니다: ${environment.resetCommand}`] }
  }

  const store = await createFileStore(resolve(options.cwd, options.out, options.runId))
  const budgets = {
    ...config.budgets,
    ...(options.maxSteps !== undefined ? { maxSteps: options.maxSteps } : {}),
  }
  const run = await explore({
    runId: options.runId,
    environment,
    driver: options.driver ?? (await playwrightDriver()),
    judge: genericJudge,
    store,
    budgets,
    artifactPath: store.artifactPath,
    ...(options.allowRisky ? { candidateOptions: { allowRisky: true } } : {}),
    ...(options.now ? { now: options.now } : {}),
  })
  await reset('after')
  await writeFile(join(store.dir, 'report.md'), renderRunMarkdown(run))
  return { ok: true, run, dir: store.dir }
}

/**
 * `qa explore run --env <name>` (docs/blackbox-qa.md §11, track B1): explores a declared,
 * non-production environment with the deterministic policy and the generic oracles.
 * Findings do not fail the command yet; refusing to start does.
 */
export async function exploreRun(options: ExploreRunOptions): Promise<CommandResult> {
  const config = (await loadQaConfig(options.cwd)).blackbox
  const now = options.now ?? (() => new Date())
  const result = await runExploration({
    cwd: options.cwd,
    config,
    env: options.env,
    out: options.out ?? config.runsDir,
    runId: options.runId ?? defaultRunId(now()),
    ...(options.maxSteps !== undefined ? { maxSteps: options.maxSteps } : {}),
    ...(options.driver ? { driver: options.driver } : {}),
    runner: options.runner ?? createProcessRunner(),
    now,
  })
  if (!result.ok) return refuse(result.reasons)
  const markdown = renderRunMarkdown(result.run)
  if (options.summary) await appendFile(options.summary, markdown)
  return { exitCode: 0, stdout: `${markdown}\n결과: ${result.dir}\n` }
}
