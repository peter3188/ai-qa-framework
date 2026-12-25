import {
  defineQaConfig,
  findingSchema,
  impactReportSchema,
  parseTestRunResult,
  traceReportSchema,
  type TestRunResult,
} from '@aqf/core'
import { describe, expect, it } from 'vitest'
import {
  evaluateGate,
  lineRanges,
  parseUnifiedDiff,
  renderGateMarkdown,
  COMMENT_MARKER,
  RULES,
  type GateContext,
  type LineCoverage,
} from '../src/index.ts'

const config = defineQaConfig()

function run(
  tool: string,
  tests: { name: string; status?: string; filePath?: string; flaky?: boolean; tags?: string[] }[],
): TestRunResult {
  return parseTestRunResult({
    results: {
      tool: { name: tool },
      summary: { tests: tests.length, passed: 0, failed: 0, skipped: 0, start: 0, stop: 0 },
      tests: tests.map((t) => ({ status: 'passed', duration: 1, ...t })),
    },
  })
}

/** Builds a `git diff -U0` text adding `lines` (line number → text) to `path`. */
function added(
  path: string,
  lines: Record<number, string>,
  removed: Record<number, string> = {},
): string {
  const body = [
    ...Object.entries(removed).flatMap(([n, text]) => [`@@ -${n} +${n},0 @@`, `-${text}`]),
    ...Object.entries(lines).flatMap(([n, text]) => [`@@ -${n},0 +${n} @@`, `+${text}`]),
  ]
  return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...body].join('\n')
}

const coverageOf = (files: Record<string, Record<number, number>>): LineCoverage =>
  new Map(
    Object.entries(files).map(([file, lines]) => [
      file,
      new Map(Object.entries(lines).map(([line, hits]) => [Number(line), hits])),
    ]),
  )

const SRC = 'apps/web/app/utils/price.ts'
const TEST = 'apps/web/test/unit/price.test.ts'

function context(overrides: Partial<GateContext> = {}): GateContext {
  return {
    thresholds: config.gate,
    impactConfig: config.impact,
    jobs: {
      static: 'success',
      impact: 'success',
      unit: 'success',
      e2e: 'success',
      trace: 'success',
    },
    runs: [run('vitest', [{ name: '[REQ-001:AC1] sums', filePath: TEST }])],
    diff: parseUnifiedDiff(added(SRC, { 1: 'export const a = 1', 2: 'export const b = 2' })),
    coverage: coverageOf({ [SRC]: { 1: 1, 2: 1, 3: 0 } }),
    ...overrides,
  }
}

const rule = (ctx: GateContext, id: string) => {
  const found = evaluateGate(ctx).rules.find((r) => r.id === id)
  if (!found) throw new Error(`rule ${id} missing`)
  return found
}

describe('evaluateGate — a good change', () => {
  const report = evaluateGate(context(), new Date('2026-12-12T00:00:00.000Z'))

  it('passes with every blocking rule green', () => {
    expect(report.passed).toBe(true)
    expect(report.rules.map((r) => `${r.id}:${r.status}`)).toEqual([
      'G0:passed',
      'G1:passed',
      'G2:passed',
      'G3:passed',
      'G4:passed',
      'G5:passed',
      'G6:skipped',
      'G7:skipped',
      'G8:skipped',
      'G9:passed',
      'G10:passed',
      'G11:skipped',
      'G12:skipped',
    ])
  })

  it('records metrics', () => {
    expect(report.metrics).toEqual({
      diffCoverage: 100,
      lineCoverage: 66.7,
      mutationScore: null,
      tests: 1,
      failedTests: 0,
      flakyTests: 0,
    })
  })
})

describe('G0–G2: jobs and test results', () => {
  it('G0 fails when a supporting job failed', () => {
    const g0 = rule(
      context({ jobs: { static: 'success', impact: 'failure', trace: 'success' } }),
      'G0',
    )
    expect(g0).toMatchObject({ status: 'failed', details: ['impact: failure'] })
  })

  it('G1 fails when the static job failed and blocks the gate', () => {
    const ctx = context({ jobs: { static: 'failure' } })
    expect(rule(ctx, 'G1')).toMatchObject({ status: 'failed', summary: 'static 잡: failure' })
    expect(rule(ctx, 'G10')).toMatchObject({
      status: 'skipped',
      summary: 'static 잡이 성공하지 않아 판정 불가 (G1 참고)',
    })
    expect(evaluateGate(ctx).passed).toBe(false)
  })

  it('G2 lists failing tests and failed test jobs', () => {
    const ctx = context({
      jobs: { static: 'success', unit: 'failure', e2e: 'success' },
      runs: [run('vitest', [{ name: 'breaks', status: 'failed', filePath: TEST }, { name: 'ok' }])],
    })
    expect(rule(ctx, 'G2')).toMatchObject({
      status: 'failed',
      summary: '실패 1건 / 2건',
      details: ['unit 잡: failure', `vitest: ${TEST} — breaks`],
    })
  })

  it('G2 passes when nothing ran (enforce mode selected nothing)', () => {
    expect(rule(context({ runs: [] }), 'G2')).toMatchObject({
      status: 'passed',
      summary: '실행된 테스트 없음',
    })
  })
})

describe('G3: incident regression tests', () => {
  it('fails when an incident test is skipped', () => {
    const ctx = context({
      runs: [
        run('vitest', [{ name: '@INC-2026-001 keeps total', status: 'skipped', filePath: TEST }]),
      ],
    })
    expect(rule(ctx, 'G3')).toMatchObject({
      status: 'failed',
      details: ['INC-2026-001 테스트가 skipped: @INC-2026-001 keeps total'],
    })
  })

  it('fails when an incident reference is removed from a test file', () => {
    const diff = parseUnifiedDiff(added(TEST, {}, { 7: "it('@INC-2026-001 keeps total', () => {" }))
    expect(rule(context({ diff }), 'G3').details).toEqual([
      `${TEST}: INC-2026-001 참조가 삭제됨 (원래 7행)`,
    ])
  })

  it('allows moving an incident test (removed and re-added)', () => {
    const diff = parseUnifiedDiff(
      [
        added(TEST, {}, { 7: "it('@INC-2026-001 keeps total', () => {" }),
        added('apps/web/test/unit/other.test.ts', { 3: "it('@INC-2026-001 keeps total', () => {" }),
      ].join('\n'),
    )
    expect(rule(context({ diff }), 'G3').status).toBe('passed')
  })

  it('only counts incident tests inside the trace scope', () => {
    const ctx = context({
      traceTestFiles: ['apps/**'],
      runs: [
        run('vitest', [
          {
            name: '@INC-2026-001 data in a title',
            status: 'skipped',
            filePath: 'packages/core/test/t.test.ts',
          },
        ]),
      ],
      diff: parseUnifiedDiff(added('packages/core/test/t.test.ts', {}, { 3: "'@INC-2026-001'" })),
    })
    expect(rule(ctx, 'G3')).toMatchObject({ status: 'passed', summary: '장애 회귀 테스트 없음' })
  })

  it('counts passing incident tests', () => {
    const ctx = context({ runs: [run('playwright', [{ name: 'total', tags: ['INC-2026-002'] }])] })
    expect(rule(ctx, 'G3').summary).toBe('장애 회귀 테스트 1건 통과')
  })
})

describe('G4: .only and skip without a reason', () => {
  const diffFor = (lines: Record<number, string>) => parseUnifiedDiff(added(TEST, lines))

  it.each([
    ["it.only('x', () => {})", '.only 사용'],
    ["describe.only('x', () => {})", '.only 사용'],
    ["it.skip('x', () => {})", '이슈 링크(#123 또는 URL) 없는 skip'],
    ["test.skip(browserName === 'webkit', 'flaky')", '이슈 링크(#123 또는 URL) 없는 skip'],
    ["xit('x', () => {})", '이슈 링크(#123 또는 URL) 없는 skip'],
  ])('flags %s', (line, message) => {
    const result = rule(context({ diff: diffFor({ 10: line }) }), 'G4')
    expect(result).toMatchObject({ status: 'failed', details: [`${TEST}:10 ${message}`] })
  })

  it.each<Record<number, string>>([
    { 10: "it.skip('x', () => {}) // #42" },
    { 9: '// blocked by https://github.com/o/r/issues/7', 10: "it.skip('x', () => {})" },
  ])('accepts a skip with an issue link on the same or previous line', (lines) => {
    expect(rule(context({ diff: diffFor(lines) }), 'G4').status).toBe('passed')
  })

  it('ignores .only / .skip that only appear inside strings (test data)', () => {
    const lines = { 3: `["it.only('x', () => {})", '.only 사용']`, 4: "const s = 'it.skip('" }
    expect(rule(context({ diff: diffFor(lines) }), 'G4').status).toBe('passed')
  })

  it('ignores source files and is skipped without a diff', () => {
    expect(
      rule(context({ diff: parseUnifiedDiff(added(SRC, { 1: 'x.only(1)' })) }), 'G4').status,
    ).toBe('passed')
    expect(rule(context({ diff: undefined }), 'G4').status).toBe('skipped')
  })
})

describe('G5: diff coverage', () => {
  it('fails below the threshold and lists uncovered line ranges', () => {
    const diff = parseUnifiedDiff(
      added(SRC, { 1: 'a', 2: 'b', 3: 'c', 4: 'd', 5: 'e', 9: 'not instrumented' }),
    )
    const coverage = coverageOf({ [SRC]: { 1: 1, 2: 0, 3: 0, 4: 0, 5: 1 } })
    const ctx = context({ diff, coverage })

    expect(rule(ctx, 'G5')).toMatchObject({
      status: 'failed',
      summary: '40% (2/5줄)',
      details: [`${SRC}: 2-4행 미커버`],
    })
    expect(evaluateGate(ctx).passed).toBe(false)
  })

  it('passes exactly at the threshold', () => {
    const diff = parseUnifiedDiff(added(SRC, { 1: 'a', 2: 'b', 3: 'c', 4: 'd', 5: 'e' }))
    const coverage = coverageOf({ [SRC]: { 1: 1, 2: 1, 3: 1, 4: 1, 5: 0 } })
    expect(rule(context({ diff, coverage }), 'G5')).toMatchObject({
      status: 'passed',
      summary: '80% (4/5줄)',
    })
  })

  it('passes when only tests, config or docs changed', () => {
    const diff = parseUnifiedDiff(added('docs/a.md', { 1: 'text' }))
    expect(rule(context({ diff }), 'G5').summary).toBe(
      '측정 대상 변경 라인 없음 (테스트·설정·문서만 변경)',
    )
  })

  it('fails when a changed source file lives in a workspace without a coverage report', () => {
    const diff = parseUnifiedDiff(
      [
        added(SRC, { 1: 'a' }),
        added('apps/other/app/x.ts', { 1: 'export const x = 1' }),
        added('apps/other/vitest.config.ts', { 1: 'export default {}' }),
        added('apps/other/test/x.test.ts', { 1: 'it()' }),
      ].join('\n'),
    )
    const ctx = context({
      diff,
      coverage: coverageOf({ [SRC]: { 1: 1 } }),
      coverageWorkspaces: ['apps/web'],
    })
    expect(rule(ctx, 'G5')).toMatchObject({
      status: 'failed',
      details: ['apps/other/app/x.ts: 이 워크스페이스의 coverage/lcov.info 없음'],
    })
    const covered = context({ diff, coverageWorkspaces: ['apps/web', 'apps/other'] })
    expect(rule(covered, 'G5').status).toBe('passed')
  })

  it('skips sources the impact config ignores (fixtures checked by their own workflow)', () => {
    const diff = parseUnifiedDiff(
      [
        added(SRC, { 1: 'a' }),
        added('evals/coverage-lab/site/app.js', { 1: 'export const price = 1' }),
        added('evals/coverage-lab/score.mjs', { 1: 'console.log(1)' }),
      ].join('\n'),
    )
    const base = {
      diff,
      coverage: coverageOf({ [SRC]: { 1: 1 } }),
      coverageWorkspaces: ['apps/web'],
    }
    expect(rule(context(base), 'G5').status).toBe('failed')
    const ignored = context({
      ...base,
      impactConfig: {
        ...config.impact,
        ignore: [...config.impact.ignore, 'evals/coverage-lab/**'],
      },
    })
    expect(rule(ignored, 'G5')).toMatchObject({ status: 'passed', summary: '100% (1/1줄)' })
  })

  it('also notices Kotlin, Java, Swift and C# sources of projects without coverage', () => {
    const diff = parseUnifiedDiff(
      [
        added(SRC, { 1: 'a' }),
        added('apps/android/app/src/main/java/Cart.kt', { 1: 'class Cart' }),
        added('apps/android/app/src/main/java/Legacy.java', { 1: 'class Legacy {}' }),
        added('apps/ios/Sources/Cart/Cart.swift', { 1: 'struct Cart {}' }),
        added('apps/ios/Package.swift', { 1: '// swift-tools-version:6.0' }),
        added('apps/unity/Assets/Scripts/Inventory.cs', { 1: 'class Inventory {}' }),
        added('apps/android/app/src/test/java/CartTest.kt', { 1: 'class CartTest' }),
      ].join('\n'),
    )
    const ctx = context({
      diff,
      coverage: coverageOf({ [SRC]: { 1: 1 } }),
      coverageWorkspaces: ['apps/web'],
      impactConfig: {
        ...config.impact,
        unitTests: [...config.impact.unitTests, 'app/src/test/**/*.kt'],
      },
    })
    expect(rule(ctx, 'G5').details).toEqual([
      'apps/android/app/src/main/java/Cart.kt: 이 워크스페이스의 coverage/lcov.info 없음',
      'apps/android/app/src/main/java/Legacy.java: 이 워크스페이스의 coverage/lcov.info 없음',
      'apps/ios/Sources/Cart/Cart.swift: 이 워크스페이스의 coverage/lcov.info 없음',
      'apps/unity/Assets/Scripts/Inventory.cs: 이 워크스페이스의 coverage/lcov.info 없음',
    ])
  })

  it('fails without a coverage report and is skipped without a diff', () => {
    expect(rule(context({ coverage: undefined }), 'G5').status).toBe('failed')
    expect(rule(context({ diff: undefined }), 'G5').status).toBe('skipped')
  })
})

describe('G6–G10', () => {
  it('G6 compares line coverage with a baseline (warn only)', () => {
    const coverage = coverageOf({ [SRC]: { 1: 1, 2: 0 } })
    // No diff, so only G6 looks at the (low) coverage.
    const dropped = context({ coverage, diff: undefined, baselineLineCoverage: 60 })
    expect(rule(dropped, 'G6')).toMatchObject({
      level: 'warn',
      status: 'failed',
      summary: '50% (기준선 60%, 변화 -10%p)',
    })
    expect(evaluateGate(dropped).passed).toBe(true)
    expect(rule(context({ coverage, baselineLineCoverage: 50.5 }), 'G6').status).toBe('passed')
  })

  it('G8 warns about uncovered high-priority criteria of affected requirements', () => {
    const trace = traceReportSchema.parse({
      generatedAt: 'x',
      summary: {
        requirements: 2,
        criteria: 3,
        coveredCriteria: 1,
        criteriaCoverage: 33.3,
        failingCriteria: 0,
        uncoveredHighPriorityCriteria: 2,
        unknownRefs: 0,
      },
      requirements: [
        {
          id: 'REQ-001',
          title: 'a',
          priority: 'high',
          filePath: 'r',
          status: 'partial',
          unscopedTests: [],
          criteria: [
            { id: 'AC1', text: 'one', status: 'passed', tests: [] },
            { id: 'AC2', text: 'two', status: 'uncovered', tests: [] },
          ],
        },
        {
          id: 'REQ-002',
          title: 'b',
          priority: 'high',
          filePath: 'r',
          status: 'uncovered',
          unscopedTests: [],
          criteria: [{ id: 'AC1', text: 'other', status: 'uncovered', tests: [] }],
        },
      ],
      unknownRefs: [],
    })
    const impact = impactReportSchema.parse({
      generatedAt: 'x',
      base: 'b',
      head: 'h',
      changedFiles: [],
      fullRunReasons: [],
      unit: { mode: 'selected', projects: [] },
      e2e: { mode: 'none', projects: [], reasons: [] },
      requirements: [{ id: 'REQ-001', files: [SRC] }],
      affectedFiles: [SRC],
    })

    expect(rule(context({ trace, impact }), 'G8')).toMatchObject({
      status: 'failed',
      level: 'warn',
      summary: '영향 REQ 1개 중 미커버 high AC 1개',
      details: ['REQ-001:AC2 two'],
    })
    expect(rule(context({ trace }), 'G8').details).toEqual(['REQ-001:AC2 two', 'REQ-002:AC1 other'])
  })

  it('G9 warns about flaky tests without blocking', () => {
    const ctx = context({
      runs: [
        run('playwright', [{ name: 'cart', flaky: true, filePath: 'apps/web/e2e/a.spec.ts' }]),
      ],
    })
    expect(rule(ctx, 'G9')).toMatchObject({ status: 'failed', level: 'warn' })
    expect(evaluateGate(ctx).passed).toBe(true)
  })
})

describe('G2 / G9: quarantined flaky tests (qa.config flaky.quarantine)', () => {
  const A = 'apps/web/test/a.test.ts'
  const entry = {
    name: 'cart total',
    file: A,
    issue: 'https://github.com/o/r/issues/9',
    until: '2026-12-31',
  }
  const now = new Date('2026-12-13T00:00:00.000Z')
  const failing = (name: string, extra: { tags?: string[] } = {}) =>
    context({
      runs: [
        run('vitest', [
          { name, status: 'failed', filePath: A, ...extra },
          { name: 'ok', filePath: A },
        ]),
      ],
    })
  const ruleAt = (ctx: GateContext, id: string, date = now) =>
    evaluateGate(ctx, date).rules.find((r) => r.id === id)

  it('keeps a quarantined failure out of G2 and reports it in G9 (warn)', () => {
    const ctx = { ...failing('cart total'), quarantine: [entry] }
    expect(ruleAt(ctx, 'G2')).toMatchObject({
      status: 'passed',
      summary: '2건 통과 (격리된 테스트 1건 실패는 G9 참고)',
    })
    expect(ruleAt(ctx, 'G9')).toMatchObject({
      status: 'failed',
      level: 'warn',
      summary: '격리된 실패 1건',
      details: [`격리됨 (~2026-12-31, ${entry.issue}): vitest: ${A} — cart total`],
    })
    expect(evaluateGate(ctx, now).passed).toBe(true)
  })

  it('counts the failure again once the quarantine has expired, and says so', () => {
    const ctx = { ...failing('cart total'), quarantine: [entry] }
    const later = new Date('2027-01-01T00:00:00.000Z')
    expect(ruleAt(ctx, 'G2', later)).toMatchObject({ status: 'failed', summary: '실패 1건 / 2건' })
    expect(ruleAt(ctx, 'G9', later)).toMatchObject({
      summary: '기한 지난 격리 1건',
      details: [
        `격리 기한 지남 (2026-12-31, ${entry.issue}): cart total — 고치거나 기한을 연장하세요`,
      ],
    })
  })

  it('never quarantines an incident regression test', () => {
    const ctx = { ...failing('cart total', { tags: ['@INC-2026-001'] }), quarantine: [entry] }
    expect(ruleAt(ctx, 'G2')).toMatchObject({ status: 'failed' })
  })

  it('shows active quarantine even when nothing failed', () => {
    expect(ruleAt({ ...context(), quarantine: [entry] }, 'G9')).toMatchObject({
      status: 'passed',
      summary: '없음 (격리 중 1건)',
    })
    expect(ruleAt(context(), 'G9')).toMatchObject({ status: 'passed', summary: '없음' })
  })

  it('combines retries, quarantined failures and expired entries', () => {
    const ctx = {
      ...context({
        runs: [
          run('vitest', [
            { name: 'cart total', status: 'failed', filePath: A },
            { name: 'r', flaky: true, filePath: A },
          ]),
        ],
      }),
      quarantine: [entry, { ...entry, name: 'old', until: '2026-01-01' }],
    }
    expect(ruleAt(ctx, 'G9')?.summary).toBe(
      '재시도 후 통과 1건, 격리된 실패 1건, 기한 지난 격리 1건',
    )
  })

  it('uses today when called without evaluateGate', () => {
    const ctx = { ...failing('cart total'), quarantine: [{ ...entry, until: '2999-12-31' }] }
    expect(RULES.find((r) => r(ctx).id === 'G2')?.(ctx).status).toBe('passed')
  })
})

describe('G7: mutation score of the changed code', () => {
  const mutants = (statuses: [number, string][]) => ({
    tool: 'stryker',
    files: [
      {
        path: SRC,
        mutants: statuses.map(([line, status]) => ({
          line,
          status: status as 'Killed',
          mutator: 'ConditionalExpression',
          replacement: 'true',
        })),
      },
    ],
  })

  it('counts only mutants on added lines and blocks below the break threshold', () => {
    // Added lines 1-2 (default diff); lines 3+ are unchanged code.
    const mutation = [
      mutants([
        [1, 'Killed'],
        [2, 'Survived'],
        [2, 'NoCoverage'],
        [3, 'Survived'],
        [3, 'Survived'],
      ]),
    ]
    const ctx = context({ mutation })
    expect(rule(ctx, 'G7')).toMatchObject({
      level: 'error',
      status: 'failed',
      summary: '33.3% (1/3 탐지) · 목표 75% 미만',
      details: [
        `${SRC}:2 ConditionalExpression → \`true\` (살아남음)`,
        `${SRC}:2 ConditionalExpression → \`true\` (테스트가 실행하지 않음)`,
      ],
    })
    expect(evaluateGate(ctx).passed).toBe(false)
    expect(evaluateGate(ctx).metrics.mutationScore).toBe(33.3)
  })

  it('passes at the break threshold and ignores errors, timeouts count as detected', () => {
    const diff = parseUnifiedDiff(added(SRC, { 1: 'a', 2: 'b', 3: 'c', 4: 'd', 5: 'e' }))
    const mutation = [
      mutants([
        [1, 'Killed'],
        [2, 'Timeout'],
        [3, 'Killed'],
        [4, 'Survived'],
        [5, 'Survived'],
        [5, 'CompileError'],
        [5, 'Ignored'],
      ]),
    ]
    expect(rule(context({ diff, mutation }), 'G7')).toMatchObject({
      status: 'passed',
      summary: '60% (3/5 탐지) · 목표 75% 미만',
    })
  })

  it('counts every mutant without a diff (push to main) and lists at most 5 survivors', () => {
    const mutation = [
      mutants(Array.from({ length: 7 }, (_, i) => [i + 10, 'Survived'] as [number, string])),
    ]
    const g7 = rule(context({ diff: undefined, mutation }), 'G7')
    expect(g7.summary).toBe('0% (0/7 탐지) · 목표 75% 미만')
    expect(g7.details).toHaveLength(6)
    expect(g7.details[5]).toBe('… 살아남은 mutant 2개 더')
  })

  it('passes when no mutant sits on a changed line, and is skipped without reports', () => {
    expect(rule(context({ mutation: [mutants([[9, 'Survived']])] }), 'G7').summary).toBe(
      '변경된 줄에 mutant 없음',
    )
    expect(rule(context(), 'G7').status).toBe('skipped')
  })
})

describe('lineRanges', () => {
  it('compresses consecutive lines', () => {
    expect(lineRanges([9, 3, 4, 5, 12, 13])).toBe('3-5, 9, 12-13')
    expect(lineRanges([])).toBe('')
  })
})

describe('renderGateMarkdown', () => {
  it('starts with the comment marker and shows a passing headline', () => {
    const md = renderGateMarkdown(evaluateGate(context()), { runUrl: 'https://ci/run/1' })
    expect(md.startsWith(`${COMMENT_MARKER}\n## ✅ Quality Gate 통과`)).toBe(true)
    expect(md).toContain('Diff coverage **100%**')
    expect(md).toContain('| ✅ | G5 Diff coverage ≥ 80% | error | 100% (2/2줄) |')
    expect(md).toContain('[CI 실행 보기](https://ci/run/1)')
  })

  it('opens the details of failing rules', () => {
    const ctx = context({ diff: parseUnifiedDiff(added(TEST, { 4: "it.only('x', () => {})" })) })
    const md = renderGateMarkdown(evaluateGate(ctx))
    expect(md).toContain('## ❌ Quality Gate 실패 — 차단 1건')
    expect(md).toContain('| ❌ | G4 .only / 사유 없는 skip | error | 1건 |')
    expect(md).toContain('<details open><summary>G4 .only / 사유 없는 skip</summary>')
  })

  it('shows warnings in the passing headline', () => {
    const ctx = context({ runs: [run('playwright', [{ name: 'x', flaky: true }])] })
    expect(renderGateMarkdown(evaluateGate(ctx))).toContain('## ✅ Quality Gate 통과 (경고 1)')
  })
})

describe('G11–G12 black-box findings (track B6, warn)', () => {
  const finding = (id: string, verdict: string, refs: string[] = ['REQ-008:AC2']) =>
    findingSchema.parse({
      id,
      verdict,
      title: `수량 100이 허용됨 ${id}`,
      severity: 'sev3',
      refs,
      oracle: 'specification',
      expected: '수량은 99 이하',
      source: 'REQ-008:AC2',
      actual: '100',
      steps: ['장바구니에서 수량 100 입력'],
      actions: [],
      reproduction: { attempts: 3, reproduced: verdict === 'confirmed' ? 3 : 1 },
      evidence: {},
      url: 'http://localhost:3200/cart',
    })
  const explore = (findings: ReturnType<typeof finding>[], promoted: string[] = []) =>
    context({ explore: { findings, promoted: new Set(promoted) } })

  it('skips both rules without exploration results', () => {
    expect(rule(context(), 'G11')).toMatchObject({ status: 'skipped', level: 'warn' })
    expect(rule(context(), 'G12').summary).toBe('블랙박스 탐색 결과 없음 (qa gate --explore)')
  })

  it('G11 warns about confirmed findings only and never blocks the gate', () => {
    const ctx = explore([
      finding('F-r1-1', 'confirmed'),
      finding('F-r1-2', 'suspected'),
      finding('F-r1-3', 'spec-question', []),
    ])
    expect(rule(ctx, 'G11')).toMatchObject({
      level: 'warn',
      status: 'failed',
      summary: '확정 결함 1건 (의심 1건 · 기획 확인 1건)',
      details: ['F-r1-1 수량 100이 허용됨 F-r1-1 (REQ-008:AC2) — http://localhost:3200/cart'],
    })
    expect(evaluateGate(ctx).passed).toBe(true)
    expect(rule(explore([finding('F-r1-2', 'suspected')]), 'G11')).toMatchObject({
      status: 'passed',
      summary: '확정 결함 없음 (의심 1건 · 기획 확인 0건)',
    })
    expect(rule(explore([finding('F-r1-3', 'spec-question', [])]), 'G11').details).toEqual([])
  })

  it('G12 lists confirmed findings no incident document mentions yet', () => {
    const findings = [finding('F-r1-1', 'confirmed'), finding('F-r1-4', 'confirmed', [])]
    expect(rule(explore(findings, ['F-r1-1']), 'G12')).toMatchObject({
      status: 'failed',
      summary: '전환 대기 1건 / 확정 2건',
      details: [
        'F-r1-4 수량 100이 허용됨 F-r1-4 — http://localhost:3200/cart → qa explore promote --finding F-r1-4',
      ],
    })
    expect(rule(explore(findings, ['F-r1-1', 'F-r1-4']), 'G12')).toMatchObject({
      status: 'passed',
      summary: '확정 결함 2건 모두 장애 문서로 전환됨',
    })
    expect(rule(explore([finding('F-r1-2', 'suspected')]), 'G12')).toMatchObject({
      status: 'passed',
      summary: '확정 결함 없음',
    })
  })
})
