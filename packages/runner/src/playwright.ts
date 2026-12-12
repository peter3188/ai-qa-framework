import { join, relative } from 'node:path'
import { z } from 'zod'
import { parseTestRunResult, type TestCase, type TestRunResult } from '@aqf/core'
import { summarize, type AdapterOptions } from './vitest.ts'

/** The parts of Playwright's built-in `json` reporter output that we rely on. */
const testSchema = z.object({
  projectName: z.string().default(''),
  status: z.enum(['expected', 'unexpected', 'flaky', 'skipped']),
  results: z.array(z.object({ duration: z.number() })).default([]),
})

const specSchema = z.object({
  title: z.string(),
  file: z.string(),
  tags: z.array(z.string()).default([]),
  tests: z.array(testSchema),
})

interface Suite {
  title: string
  file?: string
  specs?: z.input<typeof specSchema>[]
  suites?: Suite[]
}

const suiteSchema: z.ZodType<Suite> = z.lazy(() =>
  z.object({
    title: z.string(),
    file: z.string().optional(),
    specs: z.array(specSchema).optional(),
    suites: z.array(suiteSchema).optional(),
  }),
)

const playwrightJsonSchema = z.object({
  config: z.object({ rootDir: z.string().optional() }).optional(),
  suites: z.array(suiteSchema),
  stats: z.object({ startTime: z.string(), duration: z.number() }),
})

const STATUS: Record<z.output<typeof testSchema>['status'], TestCase['status']> = {
  expected: 'passed',
  flaky: 'passed',
  unexpected: 'failed',
  skipped: 'skipped',
}

/** Converts Playwright `json` reporter output into the normalized result format. */
export function fromPlaywrightJson(input: unknown, options: AdapterOptions): TestRunResult {
  const report = playwrightJsonSchema.parse(input)
  const rootDir = report.config?.rootDir
  const tests: (TestCase & { project?: string })[] = []
  const projects = new Set<string>()

  const visit = (suite: Suite, path: string[]) => {
    // The top-level suite of each file is named after the file; keep only describe titles.
    const titles =
      suite.file !== undefined && suite.title === suite.file ? path : [...path, suite.title]
    for (const rawSpec of suite.specs ?? []) {
      const spec = specSchema.parse(rawSpec)
      const filePath = rootDir ? relative(options.cwd, join(rootDir, spec.file)) : spec.file
      for (const test of spec.tests) {
        if (test.projectName) projects.add(test.projectName)
        tests.push({
          name: [...titles, spec.title].join(' '),
          status: STATUS[test.status],
          duration: test.results.reduce((sum, r) => sum + Math.max(0, r.duration), 0),
          filePath,
          suite: titles,
          tags: spec.tags,
          flaky: test.status === 'flaky',
          ...(test.projectName ? { project: test.projectName } : {}),
        })
      }
    }
    for (const child of suite.suites ?? []) visit(child, titles)
  }
  for (const suite of report.suites) visit(suite, [])

  // Disambiguate names only when the same spec ran in several projects.
  const named: TestCase[] = tests.map(({ project, ...test }) =>
    projects.size > 1 && project ? { ...test, name: `${test.name} [${project}]` } : test,
  )

  const start = Date.parse(report.stats.startTime)
  if (Number.isNaN(start)) throw new Error(`invalid stats.startTime: ${report.stats.startTime}`)

  return parseTestRunResult({
    results: {
      tool: { name: 'playwright' },
      summary: summarize(named, start, start + Math.round(report.stats.duration)),
      tests: named,
    },
  })
}
