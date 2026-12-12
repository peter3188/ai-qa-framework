import { describe, expect, it } from 'vitest'
import { dashboardIndexSchema, runInfoSchema, runSnapshotSchema } from '../src/dashboard.ts'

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
