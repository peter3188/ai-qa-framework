import { z } from 'zod'

/**
 * Normalized test run result. A subset of the CTRF report format
 * (https://ctrf.io) so Vitest and Playwright output can be merged.
 */
export const testStatusSchema = z.enum(['passed', 'failed', 'skipped', 'pending', 'other'])

export const testCaseSchema = z.object({
  name: z.string().min(1),
  status: testStatusSchema,
  duration: z.number().nonnegative(),
  filePath: z.string().optional(),
  tags: z.array(z.string()).default([]),
})

export const testRunResultSchema = z.object({
  results: z.object({
    tool: z.object({ name: z.string().min(1), version: z.string().optional() }),
    summary: z.object({
      tests: z.number().int().nonnegative(),
      passed: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
      skipped: z.number().int().nonnegative(),
      pending: z.number().int().nonnegative().default(0),
      other: z.number().int().nonnegative().default(0),
      start: z.number().int().nonnegative(),
      stop: z.number().int().nonnegative(),
    }),
    tests: z.array(testCaseSchema),
  }),
})

export type TestCase = z.output<typeof testCaseSchema>
export type TestRunResult = z.output<typeof testRunResultSchema>

const TRACE_TAG = /(?:\[|@)((?:REQ|INC)-[\w-]+?)(?:\]|(?=\s|$))/g

/** Extracts requirement / incident IDs from a test title, e.g. `[REQ-001]` or `@INC-2026-001`. */
export function extractTraceIds(title: string): string[] {
  const ids = new Set<string>()
  for (const match of title.matchAll(TRACE_TAG)) {
    if (match[1]) ids.add(match[1])
  }
  return [...ids]
}

/** Parses an unknown report and checks that the summary matches the listed tests. */
export function parseTestRunResult(input: unknown): TestRunResult {
  const result = testRunResultSchema.parse(input)
  const { summary, tests } = result.results
  if (summary.tests !== tests.length) {
    throw new Error(
      `summary.tests (${summary.tests}) does not match tests.length (${tests.length})`,
    )
  }
  if (summary.stop < summary.start) {
    throw new Error('summary.stop must not be before summary.start')
  }
  return result
}
