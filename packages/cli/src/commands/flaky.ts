import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { TestRunResult } from '@aqf/core'
import { detectFlaky, renderFlakyMarkdown } from '@aqf/gate'
import { fromPlaywrightJson, fromVitestJson } from '@aqf/runner'
import { loadQaConfig } from '../config.ts'
import type { CommandResult } from './req-lint.ts'

export interface FlakyOptions {
  cwd: string
  /** Reports of several runs of the same suite (e.g. nightly matrix). */
  vitest: string[]
  playwright: string[]
  out: string
  summary?: string
  runUrl?: string
  /** Exit 1 when a flaky test is not quarantined yet. */
  failOnFlaky?: boolean
  now?: Date
}

/** `qa flaky` — compares repeated runs and lists tests with mixed results (docs/qa-strategy.md §5.3). */
export async function flaky(options: FlakyOptions): Promise<CommandResult> {
  const { cwd } = options
  const config = await loadQaConfig(cwd)
  const json = async (path: string): Promise<unknown> =>
    JSON.parse(await readFile(resolve(cwd, path), 'utf8'))

  const runs: TestRunResult[] = []
  for (const path of options.vitest) runs.push(fromVitestJson(await json(path), { cwd }))
  for (const path of options.playwright) runs.push(fromPlaywrightJson(await json(path), { cwd }))
  if (runs.length === 0)
    return { exitCode: 1, stdout: 'qa flaky needs --vitest or --playwright reports\n' }

  const report = detectFlaky(runs, {
    quarantine: config.flaky.quarantine,
    ...(options.now ? { now: options.now } : {}),
  })
  const markdown = renderFlakyMarkdown(report, options.runUrl ? { runUrl: options.runUrl } : {})
  const outDir = resolve(cwd, options.out)
  await mkdir(outDir, { recursive: true })
  await writeFile(join(outDir, 'flaky.json'), `${JSON.stringify(report, null, 2)}\n`)
  await writeFile(join(outDir, 'flaky.md'), markdown)
  if (options.summary) await appendFile(options.summary, markdown)

  const unhandled = report.flaky.filter((t) => !t.quarantinedUntil).length
  return { exitCode: options.failOnFlaky && unhandled > 0 ? 1 : 0, stdout: markdown }
}
