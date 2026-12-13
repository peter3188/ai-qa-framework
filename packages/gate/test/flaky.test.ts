import { parseTestRunResult, type QuarantineEntry, type TestRunResult } from '@aqf/core'
import { describe, expect, it } from 'vitest'
import {
  dayOf,
  detectFlaky,
  expiredQuarantine,
  quarantineOf,
  renderFlakyMarkdown,
} from '../src/index.ts'

type T = { name: string; status?: string; filePath?: string; flaky?: boolean; tags?: string[] }
const run = (tool: string, tests: T[]): TestRunResult =>
  parseTestRunResult({
    results: {
      tool: { name: tool },
      summary: { tests: tests.length, passed: 0, failed: 0, skipped: 0, start: 0, stop: 0 },
      tests: tests.map((t) => ({ status: 'passed', duration: 1, ...t })),
    },
  })
const testOf = (t: T) => run('vitest', [t]).results.tests[0]!

const ENTRY: QuarantineEntry = {
  name: 'cart total',
  file: 'apps/web/test/**/*.test.ts',
  issue: 'https://github.com/o/r/issues/1',
  until: '2026-12-31',
}
const TODAY = '2026-12-13'

describe('quarantineOf', () => {
  it('matches the exact name in a file covered by the glob or path', () => {
    const test = testOf({ name: 'cart total', filePath: 'apps/web/test/unit/cart.test.ts' })
    expect(quarantineOf(test, [ENTRY], TODAY)).toBe(ENTRY)
    const exact = { ...ENTRY, file: 'apps/web/test/unit/cart.test.ts' }
    expect(quarantineOf(test, [exact], TODAY)).toBe(exact)
  })

  it('needs the same name and a matching file', () => {
    expect(
      quarantineOf(
        testOf({ name: 'cart total!', filePath: 'apps/web/test/a.test.ts' }),
        [ENTRY],
        TODAY,
      ),
    ).toBeUndefined()
    expect(
      quarantineOf(
        testOf({ name: 'cart total', filePath: 'apps/other/test/a.test.ts' }),
        [ENTRY],
        TODAY,
      ),
    ).toBeUndefined()
    expect(quarantineOf(testOf({ name: 'cart total' }), [ENTRY], TODAY)).toBeUndefined()
  })

  it('matches any file when the entry has none', () => {
    const anyFile = { ...ENTRY, file: undefined }
    expect(quarantineOf(testOf({ name: 'cart total' }), [anyFile], TODAY)).toBe(anyFile)
  })

  it('applies through the last day and not after', () => {
    const test = testOf({ name: 'cart total', filePath: 'apps/web/test/a.test.ts' })
    expect(quarantineOf(test, [ENTRY], '2026-12-31')).toBe(ENTRY)
    expect(quarantineOf(test, [ENTRY], '2027-01-01')).toBeUndefined()
  })

  it('never quarantines incident regression tests (title or tag)', () => {
    const anyFile = [{ ...ENTRY, file: undefined, name: '@INC-2026-001 cart total' }]
    expect(
      quarantineOf(testOf({ name: '@INC-2026-001 cart total' }), anyFile, TODAY),
    ).toBeUndefined()
    const tagged = testOf({
      name: 'cart total',
      tags: ['@INC-2026-002'],
      filePath: 'apps/web/test/a.test.ts',
    })
    expect(quarantineOf(tagged, [ENTRY], TODAY)).toBeUndefined()
  })
})

describe('expiredQuarantine / dayOf', () => {
  it('lists entries whose last day has passed', () => {
    const old = { ...ENTRY, until: '2026-12-12' }
    expect(expiredQuarantine([ENTRY, old], TODAY)).toEqual([old])
    expect(expiredQuarantine([ENTRY], '2026-12-31')).toEqual([])
  })

  it('uses the UTC day', () => {
    expect(dayOf(new Date('2026-12-13T23:59:59.000Z'))).toBe('2026-12-13')
  })
})

describe('detectFlaky', () => {
  const now = new Date('2026-12-13T03:00:00.000Z')
  const A = 'apps/web/test/a.test.ts'

  it('flags tests that passed and failed across runs, or passed after a retry', () => {
    const report = detectFlaky(
      [
        run('vitest', [
          { name: 'mixed', filePath: A },
          { name: 'stable', filePath: A },
          { name: 'broken', status: 'failed', filePath: A },
        ]),
        run('vitest', [
          { name: 'mixed', status: 'failed', filePath: A },
          { name: 'stable', filePath: A },
          { name: 'broken', status: 'failed', filePath: A },
        ]),
        run('playwright', [{ name: 'retried', flaky: true }]),
      ],
      { now },
    )
    expect(report).toEqual({
      generatedAt: '2026-12-13T03:00:00.000Z',
      reports: 3,
      tests: 4,
      flaky: [
        { tool: 'vitest', name: 'mixed', filePath: A, runs: 2, passed: 1, failed: 1, retried: 0 },
        { tool: 'playwright', name: 'retried', runs: 1, passed: 1, failed: 0, retried: 1 },
      ],
    })
  })

  it('keeps the same name in different files or tools apart', () => {
    const report = detectFlaky(
      [
        run('vitest', [
          { name: 'x', filePath: 'a.test.ts' },
          { name: 'x', filePath: 'b.test.ts', status: 'failed' },
        ]),
        run('playwright', [{ name: 'x', filePath: 'a.test.ts', status: 'failed' }]),
      ],
      { now },
    )
    expect(report.tests).toBe(3)
    expect(report.flaky).toEqual([])
  })

  it('marks quarantined tests and orders by failures, then retries, then name', () => {
    const report = detectFlaky(
      [
        run('vitest', [
          { name: 'b', filePath: A, flaky: true },
          { name: 'cart total', filePath: A },
          { name: 'a', filePath: A, flaky: true },
        ]),
        run('vitest', [
          { name: 'b', filePath: A },
          { name: 'cart total', filePath: A, status: 'failed' },
          { name: 'a', filePath: A },
        ]),
      ],
      { now, quarantine: [ENTRY] },
    )
    expect(report.flaky.map((t) => [t.name, t.quarantinedUntil])).toEqual([
      ['cart total', '2026-12-31'],
      ['a', undefined],
      ['b', undefined],
    ])
  })

  it('defaults to the current time', () => {
    expect(Date.parse(detectFlaky([]).generatedAt)).not.toBeNaN()
  })
})

describe('renderFlakyMarkdown', () => {
  it('reports a clean run', () => {
    expect(renderFlakyMarkdown({ generatedAt: '', reports: 3, tests: 10, flaky: [] })).toBe(
      '## ✅ Flaky 테스트 없음\n\n테스트 10개 · 리포트 3개 비교\n',
    )
  })

  it('tabulates flaky tests and offers quarantine entries for the ones not yet quarantined', () => {
    const md = renderFlakyMarkdown(
      {
        generatedAt: '',
        reports: 2,
        tests: 5,
        flaky: [
          {
            tool: 'vitest',
            name: 'a | b',
            filePath: 'x.test.ts',
            runs: 2,
            passed: 1,
            failed: 1,
            retried: 0,
          },
          {
            tool: 'playwright',
            name: 'q',
            runs: 2,
            passed: 2,
            failed: 0,
            retried: 1,
            quarantinedUntil: '2026-12-31',
          },
        ],
      },
      { runUrl: 'https://ci/run/1' },
    )
    expect(md).toContain('## ⚠️ Flaky 테스트 2건')
    expect(md).toContain('테스트 5개 · 리포트 2개 비교 · [실행 보기](https://ci/run/1)')
    expect(md).toContain('| vitest | a \\| b | x.test.ts | 1 / 1 / 0 | - |')
    expect(md).toContain('| playwright | q |  | 2 / 0 / 1 | ~2026-12-31 |')
    expect(md).toContain(
      `  { name: "a | b", file: "x.test.ts", issue: 'https://github.com/…/issues/…', until: 'YYYY-MM-DD' },`,
    )
    expect(md).not.toContain('{ name: "q"')
  })
})
