import { z } from 'zod'
import { evalFaultResultSchema, evalMetricsSchema } from './blackbox.ts'
import { gateRuleResultSchema } from './gate.ts'
import { coverageStatusSchema, requirementStatusSchema } from './trace-report.ts'
import { testStatusSchema } from './test-result.ts'

/**
 * QA dashboard data (docs/architecture.md §3.3 dashboard, ADR-018).
 * `qa dashboard collect` writes one snapshot per CI run; `qa dashboard publish` stores it in the
 * `qa-data` branch as `runs/<id>.json` and adds a summary to `index.json`.
 * Snapshots from pull requests are data from untrusted code, so the app only renders them as text
 * and links only to https URLs.
 */
const percent = z.number().min(0).max(100).nullable()
const count = z.number().int().nonnegative()
const httpsUrl = z.string().regex(/^https:\/\/[^\s"'<>]+$/, 'must be an https URL')

export const DASHBOARD_SCHEMA_VERSION = 1

export const runInfoSchema = z.object({
  /** `<run id>-<attempt>`, unique per CI run. Used as the file name. */
  id: z.string().regex(/^[\w.-]{1,80}$/),
  url: httpsUrl.optional(),
  sha: z.string().regex(/^[0-9a-f]{7,40}$/),
  /** Branch name (`main`) or PR head branch. */
  ref: z.string().max(255),
  event: z.string().max(40),
  pr: z.number().int().positive().optional(),
  createdAt: z.string(),
})

export const dashboardMetricsSchema = z.object({
  tests: count,
  failedTests: count,
  skippedTests: count,
  flakyTests: count,
  diffCoverage: percent,
  lineCoverage: percent,
  /** Mutation score of every mutant measured in this run (main: all files, PR: changed files). */
  mutationScore: percent,
  /** Acceptance criteria covered by a passing test. */
  criteriaCoverage: percent,
  /** Unit test files the impact analysis selected, and how many exist. */
  selectedUnitTests: count.nullable(),
  totalUnitTests: count.nullable(),
})

export const runSummarySchema = runInfoSchema.extend({
  /** Quality Gate result; null when the gate did not run. */
  passed: z.boolean().nullable(),
  metrics: dashboardMetricsSchema,
})

const testRefSchema = z.object({
  name: z.string(),
  status: testStatusSchema,
  filePath: z.string().optional(),
})

export const runSnapshotSchema = z.object({
  schemaVersion: z.literal(DASHBOARD_SCHEMA_VERSION),
  run: runInfoSchema,
  metrics: dashboardMetricsSchema,
  gate: z
    .object({
      passed: z.boolean(),
      rules: z.array(gateRuleResultSchema.omit({ details: true })),
    })
    .nullable(),
  requirements: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      priority: z.enum(['high', 'medium', 'low']),
      status: requirementStatusSchema,
      criteria: z.array(
        z.object({
          id: z.string(),
          text: z.string(),
          status: coverageStatusSchema,
          tests: count,
        }),
      ),
    }),
  ),
  impact: z
    .object({
      changedFiles: count,
      fullRun: z.boolean(),
      unitMode: z.enum(['all', 'selected', 'none']),
      e2eMode: z.enum(['all', 'selected', 'none']),
      selectedSpecs: count,
      totalSpecs: count.nullable(),
      requirements: z.array(z.string()),
    })
    .nullable(),
  mutation: z.array(
    z.object({
      path: z.string(),
      score: percent,
      detected: count,
      undetected: count,
    }),
  ),
  incidents: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      severity: z.enum(['sev1', 'sev2', 'sev3', 'sev4']),
      status: z.enum(['open', 'mitigated', 'resolved']),
      occurredAt: z.string(),
      tests: z.array(testRefSchema),
    }),
  ),
  flaky: z.array(testRefSchema.omit({ status: true })),
})

/**
 * One black-box evaluation (`qa explore eval`, docs/blackbox-qa.md §10) in the dashboard history
 * (track B6). Recorded by the `explore` workflow, so the run identity comes from that workflow,
 * and the metrics from the eval report it merged.
 */
export const blackboxEvalSummarySchema = z.object({
  /** `<run id>-<attempt>` of the explore workflow run. */
  id: runInfoSchema.shape.id,
  url: httpsUrl.optional(),
  sha: runInfoSchema.shape.sha,
  ref: runInfoSchema.shape.ref,
  createdAt: z.string(),
  /** `deterministic` or `llm` (track B4). */
  policy: z.string().regex(/^[\w.:-]{1,40}$/),
  environment: z.string().max(80),
  metrics: evalMetricsSchema,
  /** Findings of every eval run (faults and control) by verdict. */
  findings: z.object({
    confirmed: count,
    suspected: count,
    'spec-question': count,
  }),
  faults: z.array(evalFaultResultSchema),
})

export const dashboardIndexSchema = z.object({
  schemaVersion: z.literal(DASHBOARD_SCHEMA_VERSION),
  updatedAt: z.string(),
  /** Newest first. Every entry has a `runs/<id>.json` snapshot. */
  runs: z.array(runSummarySchema),
  /** Black-box evaluations, newest first (track B6). Absent in indexes written before B6. */
  blackbox: z.array(blackboxEvalSummarySchema).optional(),
})

/**
 * Quality Gate G6 baseline: line coverage of the newest run of `branch` that measured it.
 * Pull-request runs never count, even when their head branch has the same name.
 */
export function baselineLineCoverage(
  index: z.output<typeof dashboardIndexSchema>,
  branch: string,
): number | undefined {
  const run = index.runs.find(
    (r) => r.ref === branch && r.pr === undefined && r.metrics.lineCoverage !== null,
  )
  return run?.metrics.lineCoverage ?? undefined
}

export type RunInfo = z.output<typeof runInfoSchema>
export type DashboardMetrics = z.output<typeof dashboardMetricsSchema>
export type RunSummary = z.output<typeof runSummarySchema>
export type RunSnapshot = z.output<typeof runSnapshotSchema>
export type DashboardIndex = z.output<typeof dashboardIndexSchema>
export type BlackboxEvalSummary = z.output<typeof blackboxEvalSummarySchema>
