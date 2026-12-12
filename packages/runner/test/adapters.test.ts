import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { fromPlaywrightJson, fromVitestJson } from '../src/index.ts'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

const cwd = '/repo'

describe('fromVitestJson', () => {
  const result = fromVitestJson(fixture('vitest.json'), { cwd })
  const { tests, summary, tool } = result.results

  it('flattens every assertion into one test case', () => {
    expect(tool.name).toBe('vitest')
    expect(tests.map((t) => t.name)).toEqual([
      'CartItemRow [REQ-002:AC1] shows the name and line total',
      'CartItemRow [REQ-003:AC2] emits the entered quantity',
      'validateQuantity integers [REQ-001:AC1] accepts 1',
      'validateQuantity skipped one',
      'later',
    ])
  })

  it('maps statuses (todo → pending)', () => {
    expect(tests.map((t) => t.status)).toEqual(['passed', 'failed', 'passed', 'skipped', 'pending'])
  })

  it('makes file paths relative to cwd and keeps suites and tags', () => {
    expect(tests[0]?.filePath).toBe('apps/sample-app/test/nuxt/CartItemRow.test.ts')
    expect(tests[2]?.suite).toEqual(['validateQuantity', 'integers'])
    expect(tests[1]?.tags).toEqual(['@REQ-003:AC2'])
    expect(tests[3]?.tags).toEqual([])
  })

  it('treats a missing or null duration as 0', () => {
    expect(tests[3]?.duration).toBe(0)
    expect(tests[4]?.duration).toBe(0)
  })

  it('builds a summary from the tests and the latest file end time', () => {
    expect(summary).toEqual({
      tests: 5,
      passed: 2,
      failed: 1,
      skipped: 1,
      pending: 1,
      other: 0,
      start: 1797062698013,
      stop: 1797062699497,
    })
  })

  it('maps unknown statuses to other', () => {
    const input = {
      startTime: 1,
      testResults: [
        {
          name: '/repo/a.test.ts',
          assertionResults: [{ ancestorTitles: [], title: 'x', status: 'weird', duration: 1 }],
        },
      ],
    }
    expect(fromVitestJson(input, { cwd }).results.tests[0]?.status).toBe('other')
  })

  it('rejects input that is not a Vitest JSON report', () => {
    expect(() => fromVitestJson({ suites: [] }, { cwd })).toThrow()
  })
})

describe('fromPlaywrightJson', () => {
  const result = fromPlaywrightJson(fixture('playwright.json'), { cwd })
  const { tests, summary, tool } = result.results

  it('drops the file-level suite title and joins describe titles', () => {
    expect(tool.name).toBe('playwright')
    expect(tests.map((t) => t.name)).toEqual([
      'top-level spec',
      'cart updates the total when a valid quantity is entered',
      'cart shows an error for an out-of-range quantity',
    ])
    expect(tests[1]?.suite).toEqual(['cart'])
    expect(tests[0]?.suite).toEqual([])
  })

  it('maps expected/unexpected/flaky and marks flaky tests', () => {
    expect(tests.map((t) => [t.status, t.flaky])).toEqual([
      ['failed', false],
      ['passed', false],
      ['passed', true],
    ])
  })

  it('sums retry durations', () => {
    expect(tests[2]?.duration).toBe(775)
  })

  it('resolves spec files against config.rootDir', () => {
    expect(tests[1]?.filePath).toBe('apps/sample-app/e2e/cart.spec.ts')
  })

  it('keeps tags as reported (without @)', () => {
    expect(tests[1]?.tags).toEqual(['REQ-001:AC1', 'REQ-002:AC2'])
  })

  it('derives start/stop from stats', () => {
    const start = Date.parse('2026-12-12T08:05:24.864Z')
    expect(summary.start).toBe(start)
    expect(summary.stop).toBe(start + 9647)
    expect([summary.tests, summary.passed, summary.failed]).toEqual([3, 2, 1])
  })

  it('appends the project name when a spec ran in several projects', () => {
    const input = {
      suites: [
        {
          title: 'a.spec.ts',
          file: 'a.spec.ts',
          specs: [
            {
              title: 'works',
              file: 'a.spec.ts',
              tests: [
                { projectName: 'chromium', status: 'expected', results: [{ duration: 1 }] },
                { projectName: 'firefox', status: 'expected', results: [{ duration: 2 }] },
              ],
            },
          ],
        },
      ],
      stats: { startTime: '2026-01-01T00:00:00.000Z', duration: 5 },
    }
    const names = fromPlaywrightJson(input, { cwd }).results.tests.map((t) => t.name)
    expect(names).toEqual(['works [chromium]', 'works [firefox]'])
  })

  it('keeps spec file paths as-is when rootDir is unknown', () => {
    const input = {
      suites: [
        {
          title: 'a.spec.ts',
          file: 'a.spec.ts',
          specs: [{ title: 't', file: 'a.spec.ts', tests: [{ status: 'skipped' }] }],
        },
      ],
      stats: { startTime: '2026-01-01T00:00:00.000Z', duration: 0 },
    }
    const [test] = fromPlaywrightJson(input, { cwd }).results.tests
    expect(test?.filePath).toBe('a.spec.ts')
    expect(test?.status).toBe('skipped')
  })

  it('rejects an invalid start time', () => {
    const input = { suites: [], stats: { startTime: 'not a date', duration: 0 } }
    expect(() => fromPlaywrightJson(input, { cwd })).toThrow('invalid stats.startTime')
  })
})
