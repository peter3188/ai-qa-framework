import { z } from 'zod'

/** `qa flaky`: the same tests over several runs (nightly). Flaky = passed and failed, or retried. */
export const flakyTestSchema = z.object({
  tool: z.string(),
  name: z.string(),
  filePath: z.string().optional(),
  /** Runs in which the test executed. */
  runs: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  /** Runs where it passed only after a retry. */
  retried: z.number().int().nonnegative(),
  /** Active quarantine entry for this test, if any. */
  quarantinedUntil: z.string().optional(),
})

export const flakyReportSchema = z.object({
  generatedAt: z.string(),
  /** Number of test reports (runs × tools × workspaces) that were compared. */
  reports: z.number().int().nonnegative(),
  tests: z.number().int().nonnegative(),
  flaky: z.array(flakyTestSchema),
})

export type FlakyTest = z.output<typeof flakyTestSchema>
export type FlakyReport = z.output<typeof flakyReportSchema>
