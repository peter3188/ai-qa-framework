import { defineQaConfig, type ChangedFile } from '@aqf/core'
import { describe, expect, it } from 'vitest'
import { classifyRisk, countChangedLines, dependencyDiff, type RiskInput } from '../src/index.ts'

const policy = defineQaConfig().autoMerge
const modified = (...paths: string[]): ChangedFile[] =>
  paths.map((path) => ({ path, status: 'modified' }))
const input = (over: Partial<RiskInput> = {}): RiskInput => ({
  files: modified('packages/impact/src/graph.ts', 'packages/impact/test/graph.test.ts'),
  changedLines: 40,
  dependencyChanges: [],
  title: 'fix(impact): resolve .vue imports',
  labels: [],
  ...over,
})

describe('classifyRisk', () => {
  it('lets ordinary fixes, features, docs and samples merge after CI', () => {
    expect(classifyRisk(input(), policy)).toEqual({ level: 'low', reasons: [] })
    expect(
      classifyRisk(
        input({ files: modified('docs/roadmap.md', 'apps/sample-app/app/utils/cart.ts') }),
        policy,
      ).level,
    ).toBe('low')
  })

  it.each([
    ['.github/workflows/ci.yml'],
    ['qa.config.ts'],
    ['CLAUDE.md'],
    ['docs/qa-strategy.md'],
    ['packages/gate/src/rules.ts'],
    ['packages/core/src/config.ts'],
    ['packages/cli/scripts/pack.mjs'],
  ])('keeps %s for a person (judging, security or release)', (path) => {
    const result = classifyRisk(input({ files: modified(path) }), policy)
    expect(result.level).toBe('high')
    expect(result.reasons).toEqual([`판정·보안·배포 관련 파일 변경: ${path}`])
  })

  it('also checks the old path of a rename', () => {
    const files: ChangedFile[] = [
      { path: 'packages/gate/old.ts', status: 'renamed', oldPath: 'packages/gate/src/rules.ts' },
    ]
    expect(classifyRisk(input({ files }), policy).level).toBe('high')
  })

  it('flags dependency changes, deleted tests, large changes, breaking titles and the risk:high label', () => {
    const result = classifyRisk(
      input({
        files: [
          { path: 'packages/core/test/a.test.ts', status: 'deleted' },
          { path: 'apps/web/e2e/cart.spec.ts', status: 'deleted' },
          { path: 'packages/core/src/old.ts', status: 'deleted' },
        ],
        dependencyChanges: ['packages/runner/package.json: +fast-xml-parser@~5.12.1'],
        changedLines: 1501,
        title: 'feat(core)!: rename schema',
        labels: ['risk:high'],
      }),
      policy,
    )
    expect(result).toEqual({
      level: 'high',
      reasons: [
        '의존성 변경: packages/runner/package.json: +fast-xml-parser@~5.12.1',
        '테스트 삭제: packages/core/test/a.test.ts, apps/web/e2e/cart.spec.ts',
        '변경 1501줄 (> 1500)',
        '호환성 깨짐 표시(!): feat(core)!: rename schema',
        'risk:high 라벨',
      ],
    })
  })

  it('allows exactly the line limit and follows qa.config', () => {
    expect(classifyRisk(input({ changedLines: 1500 }), policy).level).toBe('low')
    const strict = { ...policy, highRiskPaths: ['packages/impact/**'] }
    expect(classifyRisk(input(), strict).level).toBe('high')
  })

  it('recognises test files by folder or name', () => {
    const deleted = (path: string) =>
      classifyRisk(input({ files: [{ path, status: 'deleted' }] }), policy).level
    expect(deleted('apps/android/src/test/kotlin/CartTest.kt')).toBe('high')
    expect(deleted('apps/rn/__tests__/cart.tsx')).toBe('high')
    expect(deleted('apps/web/utils/cart.spec.js')).toBe('high')
    expect(deleted('apps/web/utils/contest.ts')).toBe('low')
  })
})

describe('countChangedLines', () => {
  it('counts added and deleted lines but not file headers', () => {
    const diff = [
      'diff --git a/x b/x',
      '--- a/x',
      '+++ b/x',
      '@@ -1,2 +1,2 @@',
      '-old',
      '+new',
      '+more',
      ' context',
    ].join('\n')
    expect(countChangedLines(diff)).toBe(3)
    expect(countChangedLines('')).toBe(0)
  })
})

describe('dependencyDiff', () => {
  it('lists added, removed and re-ranged dependencies in every section', () => {
    const before = JSON.stringify({
      dependencies: { zod: '^4.1.0', yaml: '^2.8.0' },
      devDependencies: { vite: '~8.4.2' },
      scripts: { a: '1' },
    })
    const after = JSON.stringify({
      dependencies: { zod: '^4.2.0', 'fast-xml-parser': '~5.12.1' },
      devDependencies: { vite: '~8.4.2' },
      scripts: { a: '2' },
    })
    expect(dependencyDiff(before, after)).toEqual([
      '+fast-xml-parser@~5.12.1',
      '-yaml',
      'zod ^4.1.0 → ^4.2.0',
    ])
  })

  it('treats a new or unreadable package.json as empty', () => {
    expect(
      dependencyDiff(undefined, JSON.stringify({ peerDependencies: { vue: '^3.5.0' } })),
    ).toEqual(['+vue@^3.5.0'])
    expect(dependencyDiff('{broken', '{}')).toEqual([])
    expect(dependencyDiff(JSON.stringify({ optionalDependencies: { x: '1' } }), undefined)).toEqual(
      ['-x'],
    )
  })
})
