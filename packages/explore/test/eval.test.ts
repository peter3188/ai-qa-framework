import {
  evalReportSchema,
  faultCatalogSchema,
  type ExplorationRun,
  type FaultCatalog,
  type Finding,
} from '@aqf/core'
import { describe, expect, it } from 'vitest'
import {
  evalRunOf,
  matchesFault,
  renderEvalMarkdown,
  scenarios,
  shard,
  summarize,
} from '../src/index.ts'

const catalog: FaultCatalog = faultCatalogSchema.parse({
  version: 1,
  target: { environment: 'shop', apply: "node shop.mjs faults '{faults}' {seed}" },
  faults: [
    {
      id: 'F01',
      title: 'detail 500',
      ref: 'REQ-007:AC5',
      kind: 'server-error',
      expected: 'confirmed',
      detect: { oracles: ['http-5xx'], url: '/api/products/3$|/api/products/3 ' },
    },
    {
      id: 'F02',
      title: 'NaN price',
      ref: 'REQ-007:AC3',
      kind: 'raw-value',
      expected: 'confirmed',
      heldOut: true,
      detect: { oracles: ['raw-value-leak'], actual: 'NaN' },
    },
    {
      id: 'F03',
      title: 'boundary',
      ref: 'REQ-008:AC2',
      kind: 'validation',
      expected: 'confirmed',
      detect: { oracles: ['spec:REQ-008:AC2'] },
    },
  ],
})

let n = 0
function finding(
  oracle: string,
  url: string,
  actual: string,
  verdict: Finding['verdict'] = 'suspected',
): Finding {
  n++
  return {
    id: `F-r-${n}`,
    verdict,
    title: actual,
    severity: 'sev3',
    refs: [],
    oracle,
    expected: '',
    source: 'generic',
    actual,
    steps: [],
    actions: [],
    reproduction: { attempts: 0, reproduced: 0 },
    evidence: { screenshots: [], events: [] },
    url,
  }
}

function run(id: string, findings: Finding[], steps = 10): ExplorationRun {
  return {
    id,
    environment: 'shop',
    baseUrl: 'http://localhost:3200/',
    mode: 'explore',
    policy: 'deterministic',
    startedAt: '2026-12-13T00:00:00.000Z',
    finishedAt: '2026-12-13T00:00:01.000Z',
    stopReason: 'no-progress',
    usage: { steps, llmCalls: 0, tokens: 0, wallMs: 1000 },
    coverage: { states: 3, transitions: 5, transitionPairs: 0, designRows: 0 },
    verdicts: {
      confirmed: 0,
      suspected: findings.length,
      'spec-question': 0,
      pass: 1,
      'not-verified': 0,
    },
    notVerified: [],
    findings,
  }
}

describe('scenarios and shards', () => {
  it('puts the control build first, then the (selected) faults', () => {
    expect(scenarios(catalog)).toEqual(['control', 'F01', 'F02', 'F03'])
    expect(scenarios(catalog, ['F03', 'F09'])).toEqual(['control', 'F03'])
  })

  it('splits scenarios round-robin over shards', () => {
    const all = scenarios(catalog)
    expect(shard(all, 1, 2)).toEqual(['control', 'F02'])
    expect(shard(all, 2, 2)).toEqual(['F01', 'F03'])
    expect(shard(all, 1, 1)).toEqual(all)
  })
})

describe('matchesFault', () => {
  const [f01, f02] = catalog.faults
  it('needs the oracle and the URL pattern (against the URL or the symptom)', () => {
    expect(
      matchesFault(f01!, { oracle: 'http-5xx', url: 'http://x/api/products/3', actual: '' }),
    ).toBe(true)
    expect(
      matchesFault(f01!, {
        oracle: 'http-5xx',
        url: 'http://x/products/3',
        actual: 'GET http://x/api/products/3 → 500',
      }),
    ).toBe(true)
    expect(
      matchesFault(f01!, { oracle: 'http-5xx', url: 'http://x/api/products/30', actual: '' }),
    ).toBe(false)
    expect(
      matchesFault(f01!, { oracle: 'console-error', url: 'http://x/api/products/3', actual: '' }),
    ).toBe(false)
  })

  it('needs the symptom pattern when there is one', () => {
    expect(
      matchesFault(f02!, { oracle: 'raw-value-leak', url: '/', actual: '- text: NaN원' }),
    ).toBe(true)
    expect(matchesFault(f02!, { oracle: 'raw-value-leak', url: '/', actual: 'undefined' })).toBe(
      false,
    )
  })
})

describe('evalRunOf', () => {
  it('only the scenario fault can match; labels override the signatures', () => {
    const own = finding('http-5xx', 'http://x/api/products/3', '500')
    const other = finding('raw-value-leak', 'http://x/', 'NaN')
    const relabelled = finding('console-error', 'http://x/', 'boom')
    const record = evalRunOf('F01', 2, run('eval-f01-r2', [own, other, relabelled]), catalog, {
      [relabelled.id]: 'F01',
    })
    expect(record).toMatchObject({ scenario: 'F01', repeat: 2, runId: 'eval-f01-r2' })
    expect(record.findings.map((f) => f.matched)).toEqual(['F01', null, 'F01'])
  })

  it('nothing matches in the control build, unless labelled', () => {
    const f = finding('http-5xx', 'http://x/api/products/3', '500')
    expect(evalRunOf('control', 1, run('c', [f]), catalog).findings[0]?.matched).toBeNull()
  })
})

describe('summarize', () => {
  const meta = { environment: 'shop', policy: 'deterministic', generatedAt: '2026-12-13T00:00:00Z' }
  const runs = [
    evalRunOf('control', 1, run('c1', [finding('console-error', '/', 'x')], 20), catalog),
    evalRunOf('control', 2, run('c2', [], 20), catalog),
    evalRunOf(
      'F01',
      1,
      run('a1', [finding('http-5xx', '/api/products/3', '', 'confirmed')]),
      catalog,
    ),
    evalRunOf('F01', 2, run('a2', [finding('http-5xx', '/api/products/3', '')]), catalog),
    evalRunOf('F02', 1, run('b1', [finding('console-error', '/', 'noise', 'confirmed')]), catalog),
    evalRunOf('F02', 2, run('b2', []), catalog),
  ]
  const report = summarize(catalog, runs, meta)

  it('counts detections per fault and skips faults that did not run', () => {
    expect(report.faults).toEqual([
      {
        id: 'F01',
        kind: 'server-error',
        expected: 'confirmed',
        heldOut: false,
        repeats: 2,
        detected: 2,
        verdictCorrect: 1,
      },
      {
        id: 'F02',
        kind: 'raw-value',
        expected: 'confirmed',
        heldOut: true,
        repeats: 2,
        detected: 0,
        verdictCorrect: 0,
      },
    ])
  })

  it('computes the metrics of docs/blackbox-qa.md §10.3', () => {
    expect(report.metrics).toEqual({
      recall: 0.5,
      recallHeldOut: 0,
      recallAny: 0.5,
      confirmedPrecision: 0.5,
      unmatchedRate: 0.333,
      controlFindingsPerRun: { confirmed: 0, suspected: 0.5, 'spec-question': 0 },
      redetectionRate: 1,
      reproductionRate: null,
      verdictAccuracy: 0.5,
      cost: {
        runs: 6,
        steps: 80,
        wallMs: 6000,
        llmCalls: 0,
        tokens: 0,
        meanStepsPerRun: 13.333,
        stepsPerDetection: 40,
      },
    })
    expect(evalReportSchema.parse(report)).toEqual(report)
  })

  it('reports n/a instead of dividing by zero', () => {
    const empty = summarize(catalog, [], meta)
    expect(empty.faults).toEqual([])
    expect(empty.metrics.recall).toBeNull()
    expect(empty.metrics.controlFindingsPerRun.suspected).toBeNull()
    expect(empty.metrics.cost.meanStepsPerRun).toBeNull()
  })

  it('renders a Korean markdown summary', () => {
    const markdown = renderEvalMarkdown(report)
    expect(markdown).toContain('## 블랙박스 평가 (shop, deterministic)')
    expect(markdown).toContain('| 탐지율 (실행 기준) | 50% |')
    expect(markdown).toContain('| 재현율 (재실행) | 재실행한 발견 없음 |')
    expect(markdown).toContain('| F02 (평가 전용) | raw-value | confirmed | 0/2 | 0/2 |')
    expect(markdown).toContain('실행 6회 · 단계 80 (실행당 13.333) · 6초')
    expect(markdown).toContain(
      '### 대조군(결함 없음)의 발견 — 모두 오탐\n\n- 1회 — suspected · console-error: x',
    )
    expect(markdown).toContain(
      '### 결함 실행에서 매칭되지 않은 발견 (상위 10)\n\n- 1회 — confirmed · console-error: noise',
    )
    const empty = renderEvalMarkdown(summarize(catalog, [], meta))
    expect(empty).toContain('| 탐지율 (실행 기준) | — |')
    expect(empty).not.toContain('###')
  })
})
