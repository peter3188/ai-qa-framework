import { appendFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { checkEnvironment, type BrowserDriver, type ProcessRunner } from '@aqf/core'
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

/**
 * `qa explore run --env <name>` (docs/blackbox-qa.md §11, track B1): explores a declared,
 * non-production environment with the deterministic policy and the generic oracles.
 * Findings do not fail the command yet; refusing to start does.
 */
export async function exploreRun(options: ExploreRunOptions): Promise<CommandResult> {
  const config = (await loadQaConfig(options.cwd)).blackbox
  const declared = config.environments.find((e) => e.name === options.env)
  if (!declared) {
    const names = config.environments.map((e) => e.name).join(', ') || '(없음)'
    return refuse([
      `환경 "${options.env}" 이(가) qa.config blackbox.environments 에 없습니다. 선언된 환경: ${names}`,
    ])
  }
  const check = checkEnvironment(declared, config)
  if (!check.ok) return refuse(check.reasons)
  const environment = check.environment

  const now = options.now ?? (() => new Date())
  const runId = options.runId ?? defaultRunId(now())
  if (!/^[\w-]+$/.test(runId)) return refuse([`run id must be letters, digits, _ or -: ${runId}`])

  const runner = options.runner ?? createProcessRunner()
  const reset = async (when: string) => {
    if (!environment.resetCommand) return true
    const code = await runner.run('sh', ['-c', environment.resetCommand], { cwd: options.cwd })
    if (code !== 0) process.stdout.write(`resetCommand (${when}) exit ${code}\n`)
    return code === 0
  }
  if (!(await reset('before')))
    return refuse([`resetCommand 가 실패했습니다: ${environment.resetCommand}`])

  const store = await createFileStore(resolve(options.cwd, options.out ?? config.runsDir, runId))
  const budgets = {
    ...config.budgets,
    ...(options.maxSteps !== undefined ? { maxSteps: options.maxSteps } : {}),
  }
  const run = await explore({
    runId,
    environment,
    driver: options.driver ?? (await playwrightDriver()),
    judge: genericJudge,
    store,
    budgets,
    artifactPath: store.artifactPath,
    now,
  })
  await reset('after')

  const markdown = renderRunMarkdown(run)
  await writeFile(join(store.dir, 'report.md'), markdown)
  if (options.summary) await appendFile(options.summary, markdown)
  return { exitCode: 0, stdout: `${markdown}\n결과: ${store.dir}\n` }
}
