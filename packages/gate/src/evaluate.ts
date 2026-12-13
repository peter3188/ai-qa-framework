import { gateReportSchema, type GateReport } from '@aqf/core'
import { mutationScore as scoreOf } from '@aqf/core'
import { changedMutants, diffCoverage, RULES, type GateContext } from './rules.ts'
import { dayOf } from './flaky.ts'
import { lineCoverage } from './lcov.ts'

/** Runs every rule. The gate passes when no `error`-level rule failed. */
export function evaluateGate(input: GateContext, now: Date = new Date()): GateReport {
  const ctx: GateContext = { ...input, today: input.today ?? dayOf(now) }
  const rules = RULES.map((rule) => rule(ctx))
  const tests = ctx.runs.flatMap((run) => run.results.tests)
  return gateReportSchema.parse({
    generatedAt: now.toISOString(),
    passed: !rules.some((r) => r.level === 'error' && r.status === 'failed'),
    rules,
    metrics: {
      diffCoverage: ctx.diff && ctx.coverage ? diffCoverage(ctx.diff, ctx.coverage).percent : null,
      lineCoverage: ctx.coverage ? lineCoverage(ctx.coverage).percent : null,
      mutationScore: ctx.mutation?.length
        ? scoreOf(changedMutants(ctx.mutation, ctx.diff)).score
        : null,
      tests: tests.length,
      failedTests: tests.filter((t) => t.status === 'failed').length,
      flakyTests: tests.filter((t) => t.flaky).length,
    },
  })
}
