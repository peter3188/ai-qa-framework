import { describe, expect, it } from 'vitest'
import { extractTraceIds, parseTestRunResult } from '../src'

function report(overrides: { tests?: unknown[]; summary?: Record<string, number> } = {}) {
  const tests = overrides.tests ?? [
    { name: '[REQ-001] accepts 1', status: 'passed', duration: 3 },
    { name: 'renders', status: 'failed', duration: 5, tags: ['@REQ-002'] },
  ]
  return {
    results: {
      tool: { name: 'vitest' },
      summary: {
        tests: tests.length,
        passed: 1,
        failed: 1,
        skipped: 0,
        start: 1000,
        stop: 2000,
        ...overrides.summary,
      },
      tests,
    },
  }
}

describe('extractTraceIds', () => {
  it.each([
    ['[REQ-001] quantity accepts 1', ['REQ-001']],
    ['cart total @REQ-002', ['REQ-002']],
    ['regression @INC-2026-001 keeps total', ['INC-2026-001']],
    ['[REQ-001] [REQ-001] duplicated', ['REQ-001']],
    ['[REQ-001] and @INC-2026-003', ['REQ-001', 'INC-2026-003']],
    ['no ids here', []],
    ['REQ-001 without marker', []],
  ])('%s → %j', (title, expected) => {
    expect(extractTraceIds(title)).toEqual(expected)
  })
})

describe('parseTestRunResult', () => {
  it('parses a valid report and defaults tags to an empty list', () => {
    const result = parseTestRunResult(report())

    expect(result.results.tests[0]?.tags).toEqual([])
    expect(result.results.tests[1]?.tags).toEqual(['@REQ-002'])
    expect(result.results.summary.pending).toBe(0)
  })

  it('rejects an unknown status', () => {
    const bad = report({ tests: [{ name: 'x', status: 'broken', duration: 1 }] })
    expect(() => parseTestRunResult(bad)).toThrow()
  })

  it('rejects a negative duration', () => {
    const bad = report({ tests: [{ name: 'x', status: 'passed', duration: -1 }] })
    expect(() => parseTestRunResult(bad)).toThrow()
  })

  it('rejects a summary whose count does not match the tests', () => {
    expect(() => parseTestRunResult(report({ summary: { tests: 3 } }))).toThrow(
      'summary.tests (3) does not match tests.length (2)',
    )
  })

  it('rejects a stop time before the start time', () => {
    expect(() => parseTestRunResult(report({ summary: { start: 2000, stop: 1999 } }))).toThrow(
      'summary.stop must not be before summary.start',
    )
  })

  it('accepts equal start and stop times', () => {
    const result = parseTestRunResult(report({ summary: { start: 2000, stop: 2000 } }))
    expect(result.results.summary.stop).toBe(2000)
  })
})
