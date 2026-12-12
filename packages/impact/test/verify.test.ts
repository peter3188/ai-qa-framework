import { impactReportSchema, parseTestRunResult, type ImpactReport } from '@aqf/core'
import { describe, expect, it } from 'vitest'
import { renderImpactMarkdown, verifySelection } from '../src/index.ts'

function report(overrides: Partial<ImpactReport> = {}): ImpactReport {
  return impactReportSchema.parse({
    generatedAt: '2026-12-12T00:00:00.000Z',
    base: 'origin/main',
    head: 'HEAD',
    changedFiles: [{ path: 'apps/web/app/utils/price.ts', status: 'modified' }],
    fullRunReasons: [],
    unit: {
      mode: 'selected',
      projects: [
        { dir: 'apps/web', mode: 'selected', tests: ['test/unit/price.test.ts'] },
        { dir: 'packages/lib', mode: 'none', tests: [] },
      ],
    },
    e2e: {
      mode: 'selected',
      projects: [{ dir: 'apps/web', mode: 'selected', specs: ['e2e/home.spec.ts'] }],
      reasons: [],
    },
    requirements: [{ id: 'REQ-001', files: ['apps/web/app/utils/price.ts'] }],
    affectedFiles: ['apps/web/app/utils/price.ts', 'apps/web/test/unit/price.test.ts'],
    ...overrides,
  })
}

const run = (tool: string, tests: { filePath: string; status: string; name?: string }[]) =>
  parseTestRunResult({
    results: {
      tool: { name: tool },
      summary: { tests: tests.length, passed: 0, failed: 0, skipped: 0, start: 0, stop: 0 },
      tests: tests.map((t, i) => ({ name: t.name ?? `t${i}`, duration: 1, ...t })),
    },
  })

describe('verifySelection', () => {
  const runs = [
    run('vitest', [
      { filePath: 'apps/web/test/unit/price.test.ts', status: 'failed' },
      { filePath: 'apps/web/test/nuxt/other.test.ts', status: 'passed' },
      { filePath: 'packages/lib/test/math.test.ts', status: 'passed' },
    ]),
    run('playwright', [
      { filePath: 'apps/web/e2e/home.spec.ts', status: 'passed' },
      { filePath: 'apps/web/e2e/about.spec.ts', status: 'passed' },
    ]),
  ]

  it('has no misses when every failing test was selected', () => {
    expect(verifySelection(report(), runs)).toEqual({
      misses: [],
      unitFiles: { total: 3, selected: 1 },
      e2eFiles: { total: 2, selected: 1 },
    })
  })

  it('reports failing tests outside the selection as misses', () => {
    const failing = [
      ...runs,
      run('vitest', [
        { filePath: 'packages/lib/test/math.test.ts', status: 'failed', name: 'adds' },
      ]),
      run('playwright', [
        { filePath: 'apps/web/e2e/about.spec.ts', status: 'failed', name: 'about page' },
      ]),
    ]
    expect(verifySelection(report(), failing).misses).toEqual([
      { tool: 'vitest', test: 'adds', filePath: 'packages/lib/test/math.test.ts' },
      { tool: 'playwright', test: 'about page', filePath: 'apps/web/e2e/about.spec.ts' },
    ])
  })

  it('never reports misses for a full run', () => {
    const full = report({
      unit: { mode: 'all', projects: [{ dir: 'apps/web', mode: 'all', tests: [] }] },
      e2e: { mode: 'all', projects: [{ dir: 'apps/web', mode: 'all', specs: [] }], reasons: [] },
    })
    const failing = [run('vitest', [{ filePath: 'x.test.ts', status: 'failed' }])]
    expect(verifySelection(full, failing)).toMatchObject({
      misses: [],
      unitFiles: { total: 1, selected: 1 },
    })
  })

  it('treats one workspace in "all" mode as selecting everything', () => {
    const mixed = report({
      unit: {
        mode: 'selected',
        projects: [
          { dir: 'apps/web', mode: 'all', tests: [] },
          { dir: 'packages/lib', mode: 'none', tests: [] },
        ],
      },
    })
    const failing = [
      run('vitest', [{ filePath: 'packages/lib/test/math.test.ts', status: 'failed' }]),
    ]
    expect(verifySelection(mixed, failing).misses).toEqual([])
  })
})

describe('renderImpactMarkdown', () => {
  it('summarizes the selection per workspace', () => {
    const md = renderImpactMarkdown(report())

    expect(md).toContain('## 변경 영향 분석')
    expect(md).toContain('변경 파일 1개 · 영향 파일 2개')
    expect(md).toContain('- Unit: **선택 실행**')
    expect(md).toContain('- 영향 요구사항: REQ-001')
    expect(md).toContain('| unit | apps/web | 선택 실행 | `test/unit/price.test.ts` |')
    expect(md).toContain('| unit | packages/lib | 실행 안 함 | - |')
    expect(md).toContain('| e2e | apps/web | 선택 실행 | `e2e/home.spec.ts` |')
    expect(md).not.toContain('전체 실행 사유')
  })

  it('lists full-run reasons and E2E reasons', () => {
    const md = renderImpactMarkdown(
      report({
        fullRunReasons: [
          { file: 'package-lock.json', reason: 'build or dependency configuration changed' },
        ],
        e2e: {
          mode: 'all',
          projects: [{ dir: 'apps/web', mode: 'all', specs: ['e2e/a.spec.ts'] }],
          reasons: ['apps/web: full run (fail-safe rule)'],
        },
      }),
    )
    expect(md).toContain('### 전체 실행 사유')
    expect(md).toContain('- `package-lock.json`: build or dependency configuration changed')
    expect(md).toContain('| e2e | apps/web | 전체 실행 | (전체) |')
    expect(md).toContain('- E2E: apps/web: full run (fail-safe rule)')
  })

  it('appends the shadow-mode accuracy check', () => {
    const ok = renderImpactMarkdown(report(), {
      misses: [],
      unitFiles: { total: 10, selected: 3 },
      e2eFiles: { total: 2, selected: 1 },
    })
    expect(ok).toContain('Unit 파일 3/10, E2E 파일 1/2 선택')
    expect(ok).toContain('누락 0건 ✅')

    const bad = renderImpactMarkdown(report(), {
      misses: [{ tool: 'vitest', test: 'adds', filePath: 'packages/lib/test/math.test.ts' }],
      unitFiles: { total: 10, selected: 3 },
      e2eFiles: { total: 2, selected: 1 },
    })
    expect(bad).toContain('❌ 누락 1건')
    expect(bad).toContain('  - vitest: `packages/lib/test/math.test.ts` — adds')
  })
})
