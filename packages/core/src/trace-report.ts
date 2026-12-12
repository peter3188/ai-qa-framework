import { z } from 'zod'
import { testStatusSchema } from './test-result.ts'

/** Report written by `qa trace`. Validated before it is stored (CLAUDE.md §5). */
export const coverageStatusSchema = z.enum(['passed', 'failed', 'skipped', 'uncovered'])
export const requirementStatusSchema = z.enum([
  'passed',
  'failed',
  'skipped',
  'partial',
  'uncovered',
])

export const tracedTestSchema = z.object({
  name: z.string(),
  tool: z.string(),
  status: testStatusSchema,
  filePath: z.string().optional(),
})

export const criterionTraceSchema = z.object({
  id: z.string().regex(/^AC\d+$/),
  text: z.string(),
  status: coverageStatusSchema,
  tests: z.array(tracedTestSchema),
})

export const requirementTraceSchema = z.object({
  id: z.string(),
  title: z.string(),
  priority: z.enum(['high', 'medium', 'low']),
  filePath: z.string(),
  status: requirementStatusSchema,
  criteria: z.array(criterionTraceSchema),
  /** Tests that reference the requirement but no specific criterion. */
  unscopedTests: z.array(tracedTestSchema),
})

export const unknownRefSchema = z.object({
  ref: z.string(),
  reason: z.enum(['unknown-requirement', 'unknown-criterion']),
  test: tracedTestSchema,
})

export const traceReportSchema = z.object({
  generatedAt: z.string(),
  summary: z.object({
    requirements: z.number().int().nonnegative(),
    criteria: z.number().int().nonnegative(),
    coveredCriteria: z.number().int().nonnegative(),
    /** 0–100, one decimal. 100 when there are no criteria. */
    criteriaCoverage: z.number().min(0).max(100),
    failingCriteria: z.number().int().nonnegative(),
    uncoveredHighPriorityCriteria: z.number().int().nonnegative(),
    unknownRefs: z.number().int().nonnegative(),
  }),
  requirements: z.array(requirementTraceSchema),
  unknownRefs: z.array(unknownRefSchema),
})

export type CoverageStatus = z.output<typeof coverageStatusSchema>
export type RequirementStatus = z.output<typeof requirementStatusSchema>
export type TracedTest = z.output<typeof tracedTestSchema>
export type CriterionTrace = z.output<typeof criterionTraceSchema>
export type RequirementTrace = z.output<typeof requirementTraceSchema>
export type UnknownRef = z.output<typeof unknownRefSchema>
export type TraceReport = z.output<typeof traceReportSchema>
