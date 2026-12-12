import { relative } from 'node:path'
import { z } from 'zod'
import { parseTestRunResult, type TestCase, type TestRunResult } from '@aqf/core'

/** The parts of Vitest's built-in `json` reporter output that we rely on. */
const vitestJsonSchema = z.object({
  startTime: z.number(),
  testResults: z.array(
    z.object({
      name: z.string(),
      startTime: z.number().optional(),
      endTime: z.number().optional(),
      assertionResults: z.array(
        z.object({
          ancestorTitles: z.array(z.string()).default([]),
          title: z.string(),
          fullName: z.string().optional(),
          status: z.string(),
          duration: z.number().nullish(),
          tags: z.array(z.string()).optional(),
        }),
      ),
    }),
  ),
})

const STATUS: Record<string, TestCase['status']> = {
  passed: 'passed',
  failed: 'failed',
  skipped: 'skipped',
  pending: 'pending',
  todo: 'pending',
}

export interface AdapterOptions {
  /** Absolute file paths are made relative to this directory. */
  cwd: string
}

/** Converts Vitest `--reporter=json` output into the normalized result format. */
export function fromVitestJson(input: unknown, options: AdapterOptions): TestRunResult {
  const report = vitestJsonSchema.parse(input)
  const tests: TestCase[] = []
  let stop = report.startTime

  for (const file of report.testResults) {
    const filePath = relative(options.cwd, file.name)
    if (file.endTime !== undefined) stop = Math.max(stop, file.endTime)
    for (const assertion of file.assertionResults) {
      tests.push({
        name: assertion.fullName ?? [...assertion.ancestorTitles, assertion.title].join(' '),
        status: STATUS[assertion.status] ?? 'other',
        duration: Math.max(0, assertion.duration ?? 0),
        filePath,
        suite: assertion.ancestorTitles,
        tags: assertion.tags ?? [],
        flaky: false,
      })
    }
  }

  return parseTestRunResult({
    results: {
      tool: { name: 'vitest' },
      summary: summarize(tests, Math.round(report.startTime), Math.round(stop)),
      tests,
    },
  })
}

export function summarize(tests: readonly TestCase[], start: number, stop: number) {
  const count = (status: TestCase['status']) => tests.filter((t) => t.status === status).length
  return {
    tests: tests.length,
    passed: count('passed'),
    failed: count('failed'),
    skipped: count('skipped'),
    pending: count('pending'),
    other: count('other'),
    start,
    stop: Math.max(start, stop),
  }
}
