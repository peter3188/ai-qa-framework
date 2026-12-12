import { parseTestRunResult, type TestRunResult } from '@aqf/core'
import { describe, expect, it } from 'vitest'
import {
  buildTraceReport,
  coverageStatus,
  renderTraceMarkdown,
  type Requirement,
} from '../src/index.ts'

const requirements: Requirement[] = [
  {
    id: 'REQ-002',
    title: '합계',
    priority: 'medium',
    components: [],
    criteria: [{ id: 'AC1', text: '항목 금액' }],
    filePath: 'requirements/REQ-002.md',
  },
  {
    id: 'REQ-001',
    title: '수량 | 검증',
    priority: 'high',
    components: [],
    criteria: [
      { id: 'AC1', text: '1~99 허용' },
      { id: 'AC2', text: '0 거부' },
      { id: 'AC3', text: '100 거부' },
    ],
    filePath: 'requirements/REQ-001.md',
  },
]

function run(
  tool: string,
  tests: { name: string; status: string; tags?: string[] }[],
): TestRunResult {
  return parseTestRunResult({
    results: {
      tool: { name: tool },
      summary: {
        tests: tests.length,
        passed: 0,
        failed: 0,
        skipped: 0,
        start: 0,
        stop: 0,
      },
      tests: tests.map((t) => ({ duration: 1, ...t })),
    },
  })
}

const NOW = new Date('2026-12-12T00:00:00.000Z')

describe('coverageStatus', () => {
  it.each([
    [[], 'uncovered'],
    [['passed', 'failed'], 'failed'],
    [['passed', 'skipped'], 'passed'],
    [['skipped', 'pending'], 'skipped'],
  ] as const)('%j → %s', (statuses, expected) => {
    const tests = statuses.map((status) => ({ name: 'x', tool: 'vitest', status }))
    expect(coverageStatus(tests)).toBe(expected)
  })
})

describe('buildTraceReport', () => {
  const report = buildTraceReport(
    requirements,
    [
      run('vitest', [
        { name: '[REQ-001:AC1] accepts 1', status: 'passed' },
        { name: '[REQ-001:AC2] rejects 0', status: 'failed' },
        { name: '[REQ-001] general', status: 'passed' },
        { name: '[REQ-001:AC9] typo', status: 'passed' },
        { name: '[REQ-404] missing', status: 'passed' },
        { name: '@INC-2026-001 incident', status: 'passed' },
        { name: 'untagged', status: 'passed' },
      ]),
      run('playwright', [
        { name: 'cart works', status: 'passed', tags: ['REQ-001:AC1', 'REQ-002:AC1'] },
      ]),
    ],
    NOW,
  )

  it('sorts requirements by id', () => {
    expect(report.requirements.map((r) => r.id)).toEqual(['REQ-001', 'REQ-002'])
  })

  it('collects tests per criterion from titles and tags across tools', () => {
    const [req1] = report.requirements
    expect(req1?.criteria.map((c) => [c.id, c.status, c.tests.map((t) => t.tool)])).toEqual([
      ['AC1', 'passed', ['vitest', 'playwright']],
      ['AC2', 'failed', ['vitest']],
      ['AC3', 'uncovered', []],
    ])
    expect(req1?.unscopedTests.map((t) => t.name)).toEqual(['[REQ-001] general'])
    expect(req1?.status).toBe('failed')
    expect(report.requirements[1]?.status).toBe('passed')
  })

  it('reports unknown requirements and criteria, ignoring incidents and untagged tests', () => {
    expect(report.unknownRefs.map((u) => [u.ref, u.reason])).toEqual([
      ['REQ-001:AC9', 'unknown-criterion'],
      ['REQ-404', 'unknown-requirement'],
    ])
  })

  it('summarizes coverage', () => {
    expect(report.summary).toEqual({
      requirements: 2,
      criteria: 4,
      coveredCriteria: 3,
      criteriaCoverage: 75,
      failingCriteria: 1,
      uncoveredHighPriorityCriteria: 1,
      unknownRefs: 2,
    })
    expect(report.generatedAt).toBe('2026-12-12T00:00:00.000Z')
  })

  it('marks requirements without any covered criterion as uncovered, and partial ones as partial', () => {
    const only = buildTraceReport(
      requirements,
      [run('vitest', [{ name: '[REQ-001:AC1] a', status: 'passed' }])],
      NOW,
    )
    expect(only.requirements.map((r) => r.status)).toEqual(['partial', 'uncovered'])
  })

  it('reports 100% coverage when there are no criteria', () => {
    expect(buildTraceReport([], [], NOW).summary.criteriaCoverage).toBe(100)
  })

  it('rounds coverage to one decimal', () => {
    const three = buildTraceReport(
      [requirements[1]!],
      [run('vitest', [{ name: '[REQ-001:AC1] a', status: 'passed' }])],
      NOW,
    )
    expect(three.summary.criteriaCoverage).toBe(33.3)
  })
})

describe('renderTraceMarkdown', () => {
  const report = buildTraceReport(
    requirements,
    [
      run('vitest', [
        { name: '[REQ-001:AC1] accepts 1', status: 'passed' },
        { name: '[REQ-001] general', status: 'passed' },
        { name: '[REQ-404] missing', status: 'passed' },
      ]),
    ],
    NOW,
  )
  const markdown = renderTraceMarkdown(report)

  it('shows the summary line and one row per requirement', () => {
    expect(markdown).toContain('AC 커버리지 **1/4 (25%)**')
    expect(markdown).toContain('| REQ-001 | 수량 \\| 검증 | high | ⚠️ partial | 1/3 |')
    expect(markdown).toContain('| REQ-002 | 합계 | medium | ⬜ uncovered | 0/1 |')
  })

  it('lists tests per criterion and unscoped tests', () => {
    expect(markdown).toContain('| AC1 | 1~99 허용 | ✅ passed | vitest: [REQ-001:AC1] accepts 1 |')
    expect(markdown).toContain('| AC2 | 0 거부 | ⬜ uncovered | - |')
    expect(markdown).toContain('AC를 지정하지 않은 테스트 1개')
  })

  it('lists unknown references', () => {
    expect(markdown).toContain('### 알 수 없는 참조')
    expect(markdown).toContain('| REQ-404 | unknown-requirement | vitest: [REQ-404] missing |')
  })

  it('omits the unknown section when there are none', () => {
    expect(renderTraceMarkdown(buildTraceReport(requirements, [], NOW))).not.toContain(
      '알 수 없는 참조\n',
    )
  })
})
