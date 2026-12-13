import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, matchesGlob, resolve } from 'node:path'
import {
  inTraceScope,
  testRunResultSchema,
  traceReportSchema,
  type TestRunResult,
} from '@aqf/core'
import {
  buildTraceReport,
  hasErrors,
  lintRequirements,
  loadRequirementFiles,
  renderTraceMarkdown,
} from '@aqf/requirements'
import { fromPlaywrightJson, fromVitestJson } from '@aqf/runner'
import { loadQaConfig } from '../config.ts'
import { loadDeclaredReports } from '../reports.ts'
import { formatIssues, type CommandResult } from './req-lint.ts'

/** Keeps only tests whose file matches one of the globs. */
export function scopeRun(run: TestRunResult, globs: readonly string[]): TestRunResult {
  const tests = run.results.tests.filter(
    (t) => t.filePath !== undefined && inTraceScope(t.filePath, globs, matchesGlob),
  )
  return {
    results: { ...run.results, tests, summary: { ...run.results.summary, tests: tests.length } },
  }
}

export interface TraceOptions {
  cwd: string
  dir: string
  vitest: string[]
  playwright: string[]
  /** Normalized results (core TestRunResult JSON), e.g. `results.json` of `qa explore run`. */
  results?: string[]
  out: string
  /** File to append the Markdown to, e.g. $GITHUB_STEP_SUMMARY. */
  summary?: string
  /** Fail when a referenced requirement or criterion does not exist. */
  strict: boolean
  now?: Date
}

async function readJson(cwd: string, path: string): Promise<unknown> {
  const absolute = resolve(cwd, path)
  try {
    return JSON.parse(await readFile(absolute, 'utf8'))
  } catch (cause) {
    throw new Error(`cannot read report ${path}: ${(cause as Error).message}`, { cause })
  }
}

/** `qa trace` — builds the requirements traceability report from test results. */
export async function trace(options: TraceOptions): Promise<CommandResult> {
  const { cwd } = options
  const files = await loadRequirementFiles(options.dir, cwd)
  const { requirements, issues } = lintRequirements(files)
  if (hasErrors(issues)) {
    return { exitCode: 1, stdout: `${formatIssues(issues)}\nfix requirement errors first\n` }
  }

  const runs: TestRunResult[] = []
  for (const path of options.vitest) runs.push(fromVitestJson(await readJson(cwd, path), { cwd }))
  for (const path of options.playwright) {
    runs.push(fromPlaywrightJson(await readJson(cwd, path), { cwd }))
  }
  // Android, iOS, Unity … projects declared in qa.config, labelled `<platform>/<tool>`.
  const declared = await loadDeclaredReports(cwd, (await loadQaConfig(cwd)).projects)
  runs.push(...declared.unit, ...declared.e2e)
  // Only tests inside the trace scope count (framework tests use REQ ids as test data).
  const scope = (await loadQaConfig(cwd)).trace.testFiles
  const scoped = runs.map((run) => scopeRun(run, scope))
  // Normalized results name requirements directly (black-box rows have no test file): no scope.
  for (const path of options.results ?? []) {
    scoped.push(testRunResultSchema.parse(await readJson(cwd, path)))
  }

  const report = traceReportSchema.parse(buildTraceReport(requirements, scoped, options.now))
  const markdown = renderTraceMarkdown(report)

  const outDir = resolve(cwd, options.out)
  await mkdir(outDir, { recursive: true })
  await writeFile(join(outDir, 'trace.json'), `${JSON.stringify(report, null, 2)}\n`)
  await writeFile(join(outDir, 'trace.md'), markdown)
  if (options.summary) await appendFile(options.summary, markdown)

  const failed = options.strict && report.summary.unknownRefs > 0
  return {
    exitCode: failed ? 1 : 0,
    stdout:
      markdown +
      (failed ? `\n✖ ${report.summary.unknownRefs} unknown reference(s) (strict mode)\n` : ''),
  }
}
