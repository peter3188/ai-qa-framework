import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { traceReportSchema, type TestRunResult } from '@aqf/core'
import {
  buildTraceReport,
  hasErrors,
  lintRequirements,
  loadRequirementFiles,
  renderTraceMarkdown,
} from '@aqf/requirements'
import { fromPlaywrightJson, fromVitestJson } from '@aqf/runner'
import { formatIssues, type CommandResult } from './req-lint.ts'

export interface TraceOptions {
  cwd: string
  dir: string
  vitest: string[]
  playwright: string[]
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

  const report = traceReportSchema.parse(buildTraceReport(requirements, runs, options.now))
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
