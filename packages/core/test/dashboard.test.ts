import { describe, expect, it } from 'vitest'
import {
  baselineLineCoverage,
  dashboardIndexSchema,
  runInfoSchema,
  runSnapshotSchema,
} from '../src/dashboard.ts'

const RUN = {
  id: '123-1',
  url: 'https://github.com/o/r/actions/runs/123',
  sha: 'abcdef1',
  ref: 'main',
  event: 'push',
  createdAt: '2026-12-13T00:00:00.000Z',
}

describe('runInfoSchema', () => {
  it('accepts a CI run', () => {
    expect(runInfoSchema.parse({ ...RUN, pr: 3 })).toEqual({ ...RUN, pr: 3 })
  })

  it.each(['../evil', 'a/b', '', 'x'.repeat(81), 'a b'])(
    'rejects run id %j (used as a file name)',
    (id) => {
      expect(runInfoSchema.safeParse({ ...RUN, id }).success).toBe(false)
    },
  )

  it.each([
    'javascript:alert(1)',
    'http://example.com',
    'https://a.com/"onmouseover',
    'data:text/html,x',
  ])('rejects run link %j (only https)', (url) => {
    expect(runInfoSchema.safeParse({ ...RUN, url }).success).toBe(false)
  })

  it('explains why a link was rejected', () => {
    const result = runInfoSchema.safeParse({ ...RUN, url: 'http://x.y' })
    expect(result.error?.issues.map((i) => [i.path.join('.'), i.message])).toEqual([
      ['url', 'must be an https URL'],
    ])
  })

  it('accepts every documented field value', () => {
    for (const status of ['open', 'mitigated', 'resolved'] as const) {
      for (const severity of ['sev1', 'sev2', 'sev3', 'sev4'] as const) {
        const incident = { id: 'I', title: 't', severity, status, occurredAt: 'd', tests: [] }
        expect(runSnapshotSchema.shape.incidents.element.safeParse(incident).success).toBe(true)
      }
    }
    for (const mode of ['all', 'selected', 'none'] as const) {
      const impact = {
        changedFiles: 0,
        fullRun: false,
        unitMode: mode,
        e2eMode: mode,
        selectedSpecs: 0,
        totalSpecs: null,
        requirements: [],
      }
      expect(runSnapshotSchema.shape.impact.safeParse(impact).success).toBe(true)
    }
    for (const priority of ['high', 'medium', 'low'] as const) {
      const req = {
        id: 'R',
        title: 't',
        priority,
        status: 'passed',
        criteria: [{ id: 'AC1', text: 'x', status: 'uncovered', tests: 0 }],
      }
      expect(runSnapshotSchema.shape.requirements.element.safeParse(req).success).toBe(true)
    }
  })

  it('rejects unknown enum values', () => {
    const incident = {
      id: 'I',
      title: 't',
      severity: 'sev5',
      status: 'open',
      occurredAt: 'd',
      tests: [],
    }
    expect(runSnapshotSchema.shape.incidents.element.safeParse(incident).success).toBe(false)
    expect(
      runSnapshotSchema.shape.incidents.element.safeParse({
        ...incident,
        severity: 'sev1',
        status: 'closed',
      }).success,
    ).toBe(false)
  })

  it.each(['xyz1234', 'abc', 'A'.repeat(7)])('rejects sha %j', (sha) => {
    expect(runInfoSchema.safeParse({ ...RUN, sha }).success).toBe(false)
  })

  it('rejects PR numbers below 1', () => {
    expect(runInfoSchema.safeParse({ ...RUN, pr: 0 }).success).toBe(false)
  })
})

const METRICS = {
  tests: 1,
  failedTests: 0,
  skippedTests: 0,
  flakyTests: 0,
  diffCoverage: null,
  lineCoverage: 50,
  mutationScore: null,
  criteriaCoverage: 100,
  selectedUnitTests: null,
  totalUnitTests: null,
}

describe('runSnapshotSchema / dashboardIndexSchema', () => {
  const snapshot = {
    schemaVersion: 1,
    run: RUN,
    metrics: METRICS,
    gate: null,
    requirements: [],
    impact: null,
    mutation: [],
    incidents: [],
    flaky: [],
  }

  it('accepts a minimal snapshot and index', () => {
    expect(runSnapshotSchema.parse(snapshot)).toEqual(snapshot)
    const index = {
      schemaVersion: 1,
      updatedAt: RUN.createdAt,
      runs: [{ ...RUN, passed: null, metrics: METRICS }],
    }
    expect(dashboardIndexSchema.parse(index)).toEqual(index)
  })

  it('rejects another schema version and percentages above 100', () => {
    expect(runSnapshotSchema.safeParse({ ...snapshot, schemaVersion: 2 }).success).toBe(false)
    expect(
      runSnapshotSchema.safeParse({ ...snapshot, metrics: { ...METRICS, lineCoverage: 101 } })
        .success,
    ).toBe(false)
    expect(
      runSnapshotSchema.safeParse({ ...snapshot, metrics: { ...METRICS, tests: -1 } }).success,
    ).toBe(false)
  })
})

describe('baselineLineCoverage', () => {
  const run = (ref: string, lineCoverage: number | null, pr?: number) => ({
    ...RUN,
    ref,
    ...(pr ? { pr } : {}),
    passed: true,
    metrics: { ...METRICS, lineCoverage },
  })
  const index = (...runs: ReturnType<typeof run>[]) => ({
    schemaVersion: 1 as const,
    updatedAt: RUN.createdAt,
    runs,
  })

  it('takes the newest run of the branch that measured coverage', () => {
    expect(
      baselineLineCoverage(index(run('main', null), run('main', 81.2), run('main', 70)), 'main'),
    ).toBe(81.2)
  })

  it('skips pull-request runs and other branches', () => {
    expect(
      baselineLineCoverage(index(run('main', 99, 4), run('dev', 90), run('main', 75)), 'main'),
    ).toBe(75)
    expect(baselineLineCoverage(index(run('dev', 90)), 'main')).toBeUndefined()
    expect(baselineLineCoverage(index(), 'main')).toBeUndefined()
  })

  it('accepts a zero baseline', () => {
    expect(baselineLineCoverage(index(run('main', 0)), 'main')).toBe(0)
  })
})
