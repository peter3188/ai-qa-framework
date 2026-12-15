import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { TestRunResult } from '@aqf/core'
import { detectFlaky, renderFlakyMarkdown } from '@aqf/gate'
import { fromJUnitXml, fromNUnitXml, fromPlaywrightJson, fromVitestJson } from '@aqf/runner'
import { loadQaConfig } from '../config.ts'
import { loadDeclaredReports } from '../reports.ts'
import type { CommandResult } from './req-lint.ts'

export interface FlakyOptions {
  cwd: string
  /** Reports of several runs of the same suite (e.g. nightly matrix). */
  vitest: string[]
  playwright: string[]
  /** JUnit XML reports, `[label=]path` (label = tool shown in the report, e.g. `android/gradle`). */
  junit?: string[]
  /** NUnit 3 XML reports, `[label=]path`. */
  nunit?: string[]
  /**
   * Directories that each hold one run of the qa.config `projects` reports at their repository
   * paths (a downloaded CI artifact): read like `qa gate` reads them, with the same tool labels.
   */
  declared?: string[]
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
  for (const [format, specs] of [
    ['junit', options.junit ?? []],
    ['nunit', options.nunit ?? []],
  ] as const) {
    for (const spec of specs) {
      const { tool, path } = labelled(spec, format)
      const xml = await readFile(resolve(cwd, path), 'utf8')
      runs.push(format === 'junit' ? fromJUnitXml(xml, { tool }) : fromNUnitXml(xml, { tool }))
    }
  }
  for (const dir of options.declared ?? []) {
    const reports = await loadDeclaredReports(resolve(cwd, dir), config.projects)
    runs.push(...reports.unit, ...reports.e2e)
  }
  if (runs.length === 0)
    return {
      exitCode: 1,
      stdout: 'qa flaky needs --vitest, --playwright, --junit, --nunit or --declared reports\n',
    }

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

/** `android/gradle=run-1/TEST-a.xml` → label and path; without `=` the label is the format. */
export function labelled(spec: string, format: string): { tool: string; path: string } {
  const at = spec.indexOf('=')
  if (at <= 0) return { tool: format, path: spec }
  return { tool: spec.slice(0, at), path: spec.slice(at + 1) }
}
