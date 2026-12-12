import {
  traceRefsOf,
  traceReportSchema,
  type CoverageStatus,
  type RequirementStatus,
  type TestRunResult,
  type TracedTest,
  type TraceReport,
  type UnknownRef,
} from '@aqf/core'
import type { Requirement } from './parse.ts'

/** Combines the statuses of the tests that cover one criterion. */
export function coverageStatus(tests: readonly TracedTest[]): CoverageStatus {
  if (tests.length === 0) return 'uncovered'
  if (tests.some((t) => t.status === 'failed')) return 'failed'
  if (tests.some((t) => t.status === 'passed')) return 'passed'
  return 'skipped'
}

function requirementStatus(
  criteria: readonly { status: CoverageStatus }[],
  unscoped: readonly TracedTest[],
): RequirementStatus {
  const statuses = criteria.map((c) => c.status)
  if (statuses.includes('failed') || unscoped.some((t) => t.status === 'failed')) return 'failed'
  if (statuses.length === 0 || statuses.every((s) => s === 'uncovered')) return 'uncovered'
  if (statuses.includes('uncovered')) return 'partial'
  if (statuses.every((s) => s === 'skipped')) return 'skipped'
  return 'passed'
}

const round1 = (value: number) => Math.round(value * 10) / 10

/**
 * Maps test results onto requirements and their acceptance criteria.
 * A criterion counts as covered only when a test references it explicitly (`[REQ-001:AC2]`).
 */
export function buildTraceReport(
  requirements: readonly Requirement[],
  runs: readonly TestRunResult[],
  now: Date = new Date(),
): TraceReport {
  const byId = new Map(requirements.map((r) => [r.id, r]))
  const criterionTests = new Map<string, TracedTest[]>()
  const unscopedTests = new Map<string, TracedTest[]>()
  const unknownRefs: UnknownRef[] = []
  const push = (map: Map<string, TracedTest[]>, key: string, test: TracedTest) => {
    const list = map.get(key) ?? []
    list.push(test)
    map.set(key, list)
  }

  for (const run of runs) {
    for (const test of run.results.tests) {
      const traced: TracedTest = {
        name: test.name,
        tool: run.results.tool.name,
        status: test.status,
        ...(test.filePath ? { filePath: test.filePath } : {}),
      }
      for (const ref of traceRefsOf(test)) {
        if (!ref.id.startsWith('REQ-')) continue // incidents are handled in Phase 7
        const requirement = byId.get(ref.id)
        if (!requirement) {
          unknownRefs.push({ ref: ref.id, reason: 'unknown-requirement', test: traced })
          continue
        }
        if (!ref.criterion) {
          push(unscopedTests, ref.id, traced)
          continue
        }
        if (!requirement.criteria.some((c) => c.id === ref.criterion)) {
          unknownRefs.push({
            ref: `${ref.id}:${ref.criterion}`,
            reason: 'unknown-criterion',
            test: traced,
          })
          continue
        }
        push(criterionTests, `${ref.id}:${ref.criterion}`, traced)
      }
    }
  }

  const traces = [...requirements]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((requirement) => {
      const criteria = requirement.criteria.map((criterion) => {
        const tests = criterionTests.get(`${requirement.id}:${criterion.id}`) ?? []
        return { id: criterion.id, text: criterion.text, status: coverageStatus(tests), tests }
      })
      const unscoped = unscopedTests.get(requirement.id) ?? []
      return {
        id: requirement.id,
        title: requirement.title,
        priority: requirement.priority,
        filePath: requirement.filePath,
        status: requirementStatus(criteria, unscoped),
        criteria,
        unscopedTests: unscoped,
      }
    })

  const allCriteria = traces.flatMap((t) => t.criteria.map((c) => ({ ...c, priority: t.priority })))
  const covered = allCriteria.filter((c) => c.status !== 'uncovered').length

  return traceReportSchema.parse({
    generatedAt: now.toISOString(),
    summary: {
      requirements: traces.length,
      criteria: allCriteria.length,
      coveredCriteria: covered,
      criteriaCoverage:
        allCriteria.length === 0 ? 100 : round1((covered / allCriteria.length) * 100),
      failingCriteria: allCriteria.filter((c) => c.status === 'failed').length,
      uncoveredHighPriorityCriteria: allCriteria.filter(
        (c) => c.priority === 'high' && c.status === 'uncovered',
      ).length,
      unknownRefs: unknownRefs.length,
    },
    requirements: traces,
    unknownRefs,
  })
}
