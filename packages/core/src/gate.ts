import { z } from 'zod'

/** Rule ids follow docs/qa-strategy.md §5.1. */
export const gateRuleResultSchema = z.object({
  id: z.string().regex(/^G\d+$/),
  title: z.string(),
  /** `error` blocks the merge when the rule fails, `warn` only reports. */
  level: z.enum(['error', 'warn']),
  status: z.enum(['passed', 'failed', 'skipped']),
  summary: z.string(),
  details: z.array(z.string()).default([]),
})

export const gateReportSchema = z.object({
  generatedAt: z.string(),
  passed: z.boolean(),
  rules: z.array(gateRuleResultSchema),
  /** Measured values that the dashboard (Phase 8) will chart. */
  metrics: z.object({
    diffCoverage: z.number().min(0).max(100).nullable(),
    lineCoverage: z.number().min(0).max(100).nullable(),
    mutationScore: z.number().min(0).max(100).nullable().default(null),
    tests: z.number().int().nonnegative(),
    failedTests: z.number().int().nonnegative(),
    flakyTests: z.number().int().nonnegative(),
  }),
})

export type GateRuleResult = z.output<typeof gateRuleResultSchema>
export type GateReport = z.output<typeof gateReportSchema>
