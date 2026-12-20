import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import {
  evalReportSchema,
  dashboardIndexSchema,
  runSnapshotSchema,
  type GateReport,
  type ImpactReport,
  type RunInfo,
  type RunSnapshot,
  type TestCase,
  type TestRunResult,
  type TraceReport,
} from '@aqf/core'
import type { Incident } from '@aqf/incidents'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fromPlaywrightJson, fromVitestJson } from '@aqf/runner'
import { appendEval, appendRun, buildSnapshot, summarizeEval } from '../src/commands/dashboard.ts'
import { run } from '../src/index.ts'

// Through the installed package, not a relative path: Stryker runs tests from a sandbox copy.
const RUNNER_DIR = dirname(dirname(createRequire(import.meta.url).resolve('@aqf/runner')))

const RUN: RunInfo = {
  id: '100-1',
  url: 'https://github.com/o/r/actions/runs/100',
  sha: 'abcdef1',
  ref: 'main',
  event: 'push',
  createdAt: '2026-12-12T10:00:00.000Z',
}

const test = (
  name: string,
  status: TestCase['status'],
  extra: Partial<TestCase> = {},
): TestCase => ({
  name,
  status,
  duration: 1,
  suite: [],
  tags: [],
  flaky: false,
  ...extra,
})

const testRun = (tests: TestCase[], tool = 'vitest'): TestRunResult => ({
  results: {
    tool: { name: tool },
    summary: {
      tests: tests.length,
      passed: tests.filter((t) => t.status === 'passed').length,
      failed: tests.filter((t) => t.status === 'failed').length,
      skipped: tests.filter((t) => t.status === 'skipped').length,
      pending: tests.filter((t) => t.status === 'pending').length,
      other: 0,
      start: 0,
      stop: 1,
    },
    tests,
  },
})

const GATE: GateReport = {
  generatedAt: RUN.createdAt,
  passed: false,
  rules: [
    {
      id: 'G2',
      title: '테스트 통과',
      level: 'error',
      status: 'failed',
      summary: '1건 실패',
      details: ['x'],
    },
  ],
  metrics: {
    diffCoverage: 91.5,
    lineCoverage: 88,
    mutationScore: 70,
    tests: 4,
    failedTests: 1,
    flakyTests: 1,
  },
}

const TRACE: TraceReport = {
  generatedAt: RUN.createdAt,
  summary: {
    requirements: 1,
    criteria: 2,
    coveredCriteria: 1,
    criteriaCoverage: 50,
    failingCriteria: 0,
    uncoveredHighPriorityCriteria: 1,
    unknownRefs: 0,
  },
  requirements: [
    {
      id: 'REQ-001',
      title: 'Quantity',
      priority: 'high',
      filePath: 'requirements/REQ-001.md',
      status: 'partial',
      criteria: [
        {
          id: 'AC1',
          text: 'integers only',
          status: 'passed',
          tests: [
            { name: 'a', tool: 'vitest', status: 'passed' },
            { name: 'b', tool: 'vitest', status: 'passed' },
          ],
        },
        { id: 'AC2', text: 'max 99', status: 'uncovered', tests: [] },
      ],
      unscopedTests: [],
    },
  ],
  unknownRefs: [],
}

const IMPACT: ImpactReport = {
  generatedAt: RUN.createdAt,
  base: 'a',
  head: 'b',
  changedFiles: [{ path: 'apps/web/src/a.ts', status: 'modified' }],
  fullRunReasons: [],
  unit: {
    mode: 'selected',
    projects: [
      { dir: 'apps/web', mode: 'selected', tests: ['test/a.test.ts', 'test/b.test.ts'] },
      { dir: 'packages/lib', mode: 'none', tests: [] },
    ],
  },
  e2e: {
    mode: 'selected',
    projects: [{ dir: 'apps/web', mode: 'selected', specs: ['e2e/a.spec.ts'] }],
    reasons: [],
  },
  requirements: [{ id: 'REQ-001', files: ['apps/web/src/a.ts'] }],
  affectedFiles: ['apps/web/src/a.ts'],
}

const INCIDENT: Incident = {
  id: 'INC-2026-001',
  title: 'Decimal quantity',
  severity: 'sev2',
  status: 'resolved',
  occurredAt: '2026-03-02',
  requirements: ['REQ-001'],
  components: [],
  expected: ['x'],
  sections: {},
  filePath: 'incidents/INC-2026-001.md',
}

describe('buildSnapshot', () => {
  const snapshot = buildSnapshot({
    run: RUN,
    runs: [
      testRun([
        test('@INC-2026-001 rejects decimals', 'passed', { filePath: 'apps/web/test/r.test.ts' }),
        test('adds', 'failed'),
        test('later', 'skipped'),
      ]),
      testRun(
        [
          test('cart', 'passed', {
            tags: ['INC-2026-001'],
            flaky: true,
            filePath: 'apps/web/e2e/a.spec.ts',
          }),
        ],
        'playwright',
      ),
    ],
    gate: GATE,
    trace: TRACE,
    impact: IMPACT,
    mutation: [
      {
        tool: 'stryker',
        files: [
          {
            path: 'apps/web/src/a.ts',
            mutants: [
              { line: 1, status: 'Killed', mutator: 'm' },
              { line: 2, status: 'Survived', mutator: 'm' },
            ],
          },
          { path: 'apps/web/src/b.ts', mutants: [{ line: 1, status: 'Killed', mutator: 'm' }] },
          {
            path: 'apps/web/src/c.ts',
            mutants: [{ line: 1, status: 'CompileError', mutator: 'm' }],
          },
        ],
      },
    ],
    incidents: [INCIDENT, { ...INCIDENT, id: 'INC-2026-002', status: 'open' }],
    totals: { unitTests: 10, specs: 3 },
  })

  it('totals tests over every run and takes coverage from the gate', () => {
    expect(snapshot.metrics).toEqual({
      tests: 4,
      failedTests: 1,
      skippedTests: 1,
      flakyTests: 1,
      diffCoverage: 91.5,
      lineCoverage: 88,
      mutationScore: 66.7,
      criteriaCoverage: 50,
      selectedUnitTests: 2,
      totalUnitTests: 10,
    })
  })

  it('keeps gate rules without details', () => {
    expect(snapshot.gate).toEqual({
      passed: false,
      rules: [
        { id: 'G2', title: '테스트 통과', level: 'error', status: 'failed', summary: '1건 실패' },
      ],
    })
  })

  it('summarises requirements, impact and mutation (weakest files first)', () => {
    expect(snapshot.requirements[0]?.criteria).toEqual([
      { id: 'AC1', text: 'integers only', status: 'passed', tests: 2 },
      { id: 'AC2', text: 'max 99', status: 'uncovered', tests: 0 },
    ])
    expect(snapshot.impact).toEqual({
      changedFiles: 1,
      fullRun: false,
      unitMode: 'selected',
      e2eMode: 'selected',
      selectedSpecs: 1,
      totalSpecs: 3,
      requirements: ['REQ-001'],
    })
    expect(snapshot.mutation.map((m) => [m.path, m.score])).toEqual([
      ['apps/web/src/a.ts', 50],
      ['apps/web/src/b.ts', 100],
      ['apps/web/src/c.ts', null],
    ])
  })

  it('links incidents to their regression tests by title and tag', () => {
    expect(snapshot.incidents).toEqual([
      {
        id: 'INC-2026-001',
        title: 'Decimal quantity',
        severity: 'sev2',
        status: 'resolved',
        occurredAt: '2026-03-02',
        tests: [
          {
            name: '@INC-2026-001 rejects decimals',
            status: 'passed',
            filePath: 'apps/web/test/r.test.ts',
          },
          { name: 'cart', status: 'passed', filePath: 'apps/web/e2e/a.spec.ts' },
        ],
      },
      expect.objectContaining({ id: 'INC-2026-002', status: 'open', tests: [] }),
    ])
    expect(snapshot.flaky).toEqual([{ name: 'cart', filePath: 'apps/web/e2e/a.spec.ts' }])
  })

  it('works without optional reports', () => {
    const empty = buildSnapshot({ run: RUN, runs: [], mutation: [], incidents: [] })
    expect(empty.gate).toBeNull()
    expect(empty.impact).toBeNull()
    expect(empty.metrics).toMatchObject({
      tests: 0,
      diffCoverage: null,
      mutationScore: null,
      criteriaCoverage: null,
      selectedUnitTests: null,
      totalUnitTests: null,
    })
  })

  it('rejects run links that are not https', () => {
    expect(() =>
      buildSnapshot({
        run: { ...RUN, url: 'javascript:alert(1)' },
        runs: [],
        mutation: [],
        incidents: [],
      }),
    ).toThrow()
  })
})

describe('appendRun', () => {
  const snap = (id: string, createdAt: string): RunSnapshot =>
    buildSnapshot({
      run: { ...RUN, id, createdAt },
      runs: [],
      mutation: [],
      incidents: [],
      gate: GATE,
    })
  const now = new Date('2026-12-13T00:00:00Z')

  it('starts a history and summarises the run', () => {
    const { index, removed } = appendRun(undefined, snap('1-1', '2026-12-01T00:00:00Z'), {
      keep: 5,
      now,
    })
    expect(removed).toEqual([])
    expect(index.updatedAt).toBe('2026-12-13T00:00:00.000Z')
    expect(index.runs).toEqual([expect.objectContaining({ id: '1-1', passed: false, ref: 'main' })])
  })

  it('keeps newest first, replaces re-runs and prunes beyond keep', () => {
    let index = appendRun(undefined, snap('1-1', '2026-12-01T00:00:00Z'), { keep: 2, now }).index
    index = appendRun(index, snap('3-1', '2026-12-03T00:00:00Z'), { keep: 2, now }).index
    const result = appendRun(index, snap('2-1', '2026-12-02T00:00:00Z'), { keep: 2, now })
    expect(result.index.runs.map((r) => r.id)).toEqual(['3-1', '2-1'])
    expect(result.removed).toEqual(['1-1'])

    const rerun = appendRun(result.index, snap('3-1', '2026-12-04T00:00:00Z'), { keep: 2, now })
    expect(rerun.index.runs.map((r) => [r.id, r.createdAt])).toEqual([
      ['3-1', '2026-12-04T00:00:00Z'],
      ['2-1', '2026-12-02T00:00:00Z'],
    ])
  })
})

const EVAL_METRICS = {
  recall: 0.8,
  recallHeldOut: 1,
  recallAny: 0.8,
  confirmedPrecision: 0.96,
  unmatchedRate: 0.09,
  controlFindingsPerRun: { confirmed: 0, suspected: 0, 'spec-question': 0 },
  redetectionRate: 1,
  reproductionRate: 0.8,
  verdictAccuracy: 1,
  cost: {
    runs: 2,
    steps: 300,
    wallMs: 60000,
    llmCalls: 0,
    tokens: 0,
    meanStepsPerRun: 150,
    stepsPerDetection: 150,
  },
}
const evalRun = (
  scenario: string,
  findings: { verdict: 'confirmed' | 'suspected' | 'spec-question'; matched: string | null }[],
) => ({
  scenario,
  repeat: 1,
  runId: `eval-${scenario}`,
  stopReason: 'no-progress',
  usage: { steps: 150, llmCalls: 0, tokens: 0, wallMs: 30000 },
  coverage: { states: 3, transitions: 5, transitionPairs: 0, designRows: 0 },
  findings: findings.map((f, i) => ({
    id: `F-${scenario}-${i}`,
    oracle: 'specification',
    url: 'http://localhost:3200/cart',
    actual: 'x',
    ...f,
  })),
})
const EVAL_REPORT = {
  version: 1,
  generatedAt: '2026-12-20T00:00:00Z',
  environment: 'sample-shop',
  policy: 'deterministic',
  runs: [
    evalRun('control', []),
    evalRun('F01', [
      { verdict: 'confirmed', matched: 'F01' },
      { verdict: 'suspected', matched: null },
      { verdict: 'confirmed', matched: 'F01' },
    ]),
  ],
  faults: [
    {
      id: 'F01',
      kind: 'server-error',
      expected: 'confirmed',
      heldOut: false,
      repeats: 1,
      detected: 1,
      verdictCorrect: 1,
    },
  ],
  metrics: EVAL_METRICS,
}
const EVAL_RUN = { id: '900-1', sha: 'abcdef1', ref: 'main', createdAt: '2026-12-20T01:00:00Z' }

describe('summarizeEval / appendEval (track B6)', () => {
  const now = new Date('2026-12-20T02:00:00Z')
  const parsed = () => evalReportSchema.parse(EVAL_REPORT)

  it('counts findings by verdict and keeps metrics and faults', () => {
    const summary = summarizeEval(parsed(), EVAL_RUN)
    expect(summary).toMatchObject({
      id: '900-1',
      policy: 'deterministic',
      environment: 'sample-shop',
      findings: { confirmed: 2, suspected: 1, 'spec-question': 0 },
      metrics: EVAL_METRICS,
    })
    expect(summary.faults.map((f) => f.id)).toEqual(['F01'])
  })

  it('keeps runs, orders newest first, replaces re-runs and prunes per policy', () => {
    const base = appendRun(
      undefined,
      buildSnapshot({ run: RUN, runs: [], mutation: [], incidents: [], gate: GATE }),
      { keep: 5, now },
    ).index
    const at = (id: string, createdAt: string, policy = 'deterministic') => ({
      ...summarizeEval({ ...parsed(), policy }, { ...EVAL_RUN, id, createdAt }),
    })
    let index = appendEval(base, at('1-1', '2026-12-01T00:00:00Z'), { keep: 2, now })
    index = appendEval(index, at('2-1', '2026-12-08T00:00:00Z'), { keep: 2, now })
    index = appendEval(index, at('9-1', '2026-12-09T00:00:00Z', 'llm'), { keep: 2, now })
    index = appendEval(index, at('3-1', '2026-12-15T00:00:00Z'), { keep: 2, now })
    expect(index.runs.map((r) => r.id)).toEqual([RUN.id])
    expect(index.blackbox?.map((e) => `${e.id}:${e.policy}`)).toEqual([
      '3-1:deterministic',
      '9-1:llm',
      '2-1:deterministic',
    ])
    const rerun = appendEval(index, at('3-1', '2026-12-16T00:00:00Z'), { keep: 2, now })
    expect(rerun.blackbox?.filter((e) => e.id === '3-1')).toHaveLength(1)
  })

  it('appendRun keeps the black-box history', () => {
    const withEval = appendEval(undefined, summarizeEval(parsed(), EVAL_RUN), { keep: 5, now })
    const { index } = appendRun(
      withEval,
      buildSnapshot({ run: RUN, runs: [], mutation: [], incidents: [], gate: GATE }),
      { keep: 5, now },
    )
    expect(index.blackbox?.map((e) => e.id)).toEqual(['900-1'])
  })
})

describe('qa dashboard collect / publish', () => {
  let cwd: string
  const write = async (path: string, content: string) => {
    await mkdir(dirname(join(cwd, path)), { recursive: true })
    await writeFile(join(cwd, path), content)
  }
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'aqf-dashboard-'))
    await write('package.json', JSON.stringify({ workspaces: ['apps/*'] }))
    await write('apps/web/package.json', JSON.stringify({ name: 'web' }))
    await write('apps/web/test/a.test.ts', '')
    await write('apps/web/e2e/a.spec.ts', '')
    await write('reports/gate/gate.json', JSON.stringify(GATE))
  })
  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true })
  })

  it('collects a snapshot and publishes it to the data directory', async () => {
    const collected = await run(
      [
        'dashboard',
        'collect',
        '--gate',
        'reports/gate/gate.json',
        '--trace',
        'missing.json',
        '--run-id',
        '7-1',
        '--sha',
        'abcdef1',
        '--ref',
        'main',
        '--event',
        'push',
        '--run-url',
        'https://github.com/o/r/actions/runs/7',
      ],
      cwd,
    )
    expect(collected.exitCode).toBe(0)
    expect(collected.stdout).toContain('snapshot 7-1: 0 tests, gate failed')
    expect(collected.stdout).toContain('skipped missing.json')
    const snapshot = runSnapshotSchema.parse(
      JSON.parse(await readFile(join(cwd, 'reports/dashboard/snapshot.json'), 'utf8')),
    )
    expect(snapshot.metrics.totalUnitTests).toBe(1)

    await write('qa-data/runs/stale.json', '{}')
    const published = await run(
      [
        'dashboard',
        'publish',
        '--snapshot',
        'reports/dashboard/snapshot.json',
        '--data',
        'qa-data',
      ],
      cwd,
    )
    expect(published).toEqual({ exitCode: 0, stdout: 'published 7-1 (1 runs kept)\n' })
    expect(await readdir(join(cwd, 'qa-data/runs'))).toEqual(['7-1.json'])
    const index = dashboardIndexSchema.parse(
      JSON.parse(await readFile(join(cwd, 'qa-data/index.json'), 'utf8')),
    )
    expect(index.runs.map((r) => r.id)).toEqual(['7-1'])
  })

  it('overrides the run identity with trusted values from the workflow event', async () => {
    const forged = buildSnapshot({
      run: { ...RUN, id: '9-1', ref: 'main', event: 'push' },
      runs: [],
      mutation: [],
      incidents: [],
    })
    await write('forged.json', JSON.stringify(forged))
    const result = await run(
      [
        'dashboard',
        'publish',
        '--snapshot',
        'forged.json',
        '--data',
        'qa-data',
        '--ref',
        'feature/x',
        '--event',
        'pull_request',
        '--pr',
        '5',
        '--sha',
        '1234567',
      ],
      cwd,
    )
    expect(result.exitCode).toBe(0)
    const index = dashboardIndexSchema.parse(
      JSON.parse(await readFile(join(cwd, 'qa-data/index.json'), 'utf8')),
    )
    expect(index.runs[0]).toMatchObject({
      id: '9-1',
      ref: 'feature/x',
      event: 'pull_request',
      pr: 5,
      sha: '1234567',
    })
  })

  it('collects test, mutation and incident data from real report formats', async () => {
    const fixture = (name: string) => readFile(join(RUNNER_DIR, 'test/fixtures', name), 'utf8')
    const vitest = await fixture('vitest.json')
    const playwright = await fixture('playwright.json')
    await write('apps/web/reports/vitest.json', vitest)
    await write('apps/web/reports/e2e.json', playwright)
    await write(
      'apps/web/reports/mutation/mutation.json',
      JSON.stringify({
        schemaVersion: '2',
        thresholds: { high: 75, low: 60 },
        files: {
          'src/b.ts': {
            language: 'typescript',
            source: '',
            mutants: [
              {
                id: '1',
                mutatorName: 'BooleanLiteral',
                status: 'Killed',
                location: { start: { line: 1, column: 1 }, end: { line: 1, column: 2 } },
              },
              {
                id: '2',
                mutatorName: 'BooleanLiteral',
                status: 'Survived',
                location: { start: { line: 2, column: 1 }, end: { line: 2, column: 2 } },
              },
            ],
          },
        },
      }),
    )
    await write(
      'incidents/INC-2026-001.md',
      [
        '---',
        'id: INC-2026-001',
        'title: Decimal quantity',
        'severity: sev2',
        'status: open',
        'occurredAt: 2026-03-02',
        '---',
        '',
        '## 증상',
        '',
        'x',
        '',
        '## 재현 절차',
        '',
        'y',
        '',
        '## 기대 동작',
        '',
        '- z',
        '',
      ].join('\n'),
    )

    const result = await run(
      [
        'dashboard',
        'collect',
        '--run-id',
        '8-1',
        '--sha',
        'abcdef1',
        '--ref',
        'main',
        '--event',
        'push',
        '--vitest',
        'apps/web/reports/vitest.json',
        '--playwright',
        'apps/web/reports/e2e.json',
        '--mutation',
        'apps/web/reports/mutation/mutation.json',
        '--out',
        'out/dash',
        '--pr',
        '4',
      ],
      cwd,
    )
    expect(result.exitCode).toBe(0)
    const snapshot = runSnapshotSchema.parse(
      JSON.parse(await readFile(join(cwd, 'out/dash/snapshot.json'), 'utf8')),
    )
    // The runner adapters (tested in packages/runner) are the oracle for the test totals.
    const expected = [
      fromVitestJson(JSON.parse(vitest), { cwd }),
      fromPlaywrightJson(JSON.parse(playwright), { cwd }),
    ]
    const total = expected.reduce((n, r) => n + r.results.summary.tests, 0)
    const flaky = expected.flatMap((r) => r.results.tests).filter((t) => t.flaky).length
    expect(result.stdout).toBe(`snapshot 8-1: ${total} tests, gate n/a\n`)
    expect(snapshot.metrics.tests).toBe(total)
    expect(snapshot.metrics.flakyTests).toBe(flaky)
    expect(flaky).toBeGreaterThan(0)
    expect(snapshot.flaky).toHaveLength(flaky)
    expect(snapshot.metrics.mutationScore).toBe(50)
    expect(snapshot.mutation).toEqual([
      { path: 'apps/web/src/b.ts', score: 50, detected: 1, undetected: 1 },
    ])
    expect(snapshot.incidents.map((i) => [i.id, i.status])).toEqual([['INC-2026-001', 'open']])
    expect(snapshot.run).toMatchObject({ id: '8-1', pr: 4, event: 'push' })
    expect(snapshot.metrics.totalUnitTests).toBe(1)
  })

  it('skips unreadable reports and says why', async () => {
    const result = await run(
      [
        'dashboard',
        'collect',
        '--vitest',
        'nope.json',
        '--playwright',
        'nope2.json',
        '--mutation',
        'x/reports/mutation/mutation.json',
        '--gate',
        'reports/gate/gate.json',
      ],
      cwd,
    )
    expect(result.exitCode).toBe(0)
    const lines = result.stdout.trimEnd().split('\n')
    expect(lines[0]).toMatch(/^snapshot \S+: 0 tests, gate failed$/)
    expect(lines.slice(1).map((l) => l.split(':')[0])).toEqual([
      'skipped nope.json',
      'skipped nope2.json',
      'skipped x/reports/mutation/mutation.json',
    ])
    expect(lines[1]).toMatch(/^skipped nope\.json: ENOENT[^\n]*$/)
  })

  it('reports a passing gate', async () => {
    await write('passed.json', JSON.stringify({ ...GATE, passed: true }))
    const result = await run(
      ['dashboard', 'collect', '--gate', 'passed.json', '--run-id', '1-1'],
      cwd,
    )
    expect(result.stdout).toBe('snapshot 1-1: 0 tests, gate passed\n')
  })

  describe('run identity from GitHub Actions variables', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })
    const collected = async () => {
      await run(['dashboard', 'collect'], cwd)
      return runSnapshotSchema.parse(
        JSON.parse(await readFile(join(cwd, 'reports/dashboard/snapshot.json'), 'utf8')),
      ).run
    }

    it('uses run id, attempt, sha and branch; an empty GITHUB_HEAD_REF (push) falls back', async () => {
      vi.stubEnv('GITHUB_RUN_ID', '55')
      vi.stubEnv('GITHUB_RUN_ATTEMPT', '2')
      vi.stubEnv('GITHUB_SHA', 'abcdef1234')
      vi.stubEnv('GITHUB_HEAD_REF', '')
      vi.stubEnv('GITHUB_REF_NAME', 'main')
      vi.stubEnv('GITHUB_EVENT_NAME', 'push')
      expect(await collected()).toMatchObject({
        id: '55-2',
        sha: 'abcdef1234',
        ref: 'main',
        event: 'push',
      })
    })

    it('prefers the PR head branch and defaults the attempt to 1', async () => {
      vi.stubEnv('GITHUB_RUN_ID', '56')
      vi.stubEnv('GITHUB_RUN_ATTEMPT', '')
      vi.stubEnv('GITHUB_HEAD_REF', 'feature/x')
      vi.stubEnv('GITHUB_REF_NAME', '12/merge')
      expect(await collected()).toMatchObject({ id: '56-1', ref: 'feature/x' })
    })

    it('falls back to local values outside CI', async () => {
      for (const name of [
        'GITHUB_RUN_ID',
        'GITHUB_SHA',
        'GITHUB_HEAD_REF',
        'GITHUB_REF_NAME',
        'GITHUB_EVENT_NAME',
      ]) {
        vi.stubEnv(name, '')
      }
      const info = await collected()
      expect(info).toMatchObject({ id: 'local', sha: '0000000', ref: 'local', event: 'local' })
      expect(info).not.toHaveProperty('url')
      expect(info).not.toHaveProperty('pr')
    })
  })

  it('reports how many runs were pruned', async () => {
    const publish = async (id: string, createdAt: string) => {
      await write(
        `${id}.json`,
        JSON.stringify(
          buildSnapshot({ run: { ...RUN, id, createdAt }, runs: [], mutation: [], incidents: [] }),
        ),
      )
      return run(
        [
          'dashboard',
          'publish',
          '--snapshot',
          `${id}.json`,
          '--data',
          'qa-data',
          '--keep',
          '1',
          '--pr',
          'x',
        ],
        cwd,
      )
    }
    expect((await publish('1-1', '2026-12-01T00:00:00Z')).stdout).toBe(
      'published 1-1 (1 runs kept)\n',
    )
    expect((await publish('2-1', '2026-12-02T00:00:00Z')).stdout).toBe(
      'published 2-1 (1 runs kept, 1 removed)\n',
    )
    expect(await readdir(join(cwd, 'qa-data/runs'))).toEqual(['2-1.json'])
    const index = dashboardIndexSchema.parse(
      JSON.parse(await readFile(join(cwd, 'qa-data/index.json'), 'utf8')),
    )
    // An invalid --pr is ignored instead of overriding the snapshot.
    expect(index.runs[0]).not.toHaveProperty('pr')
  })

  it('starts a new history when index.json is corrupt', async () => {
    await write('qa-data/index.json', '{"broken"')
    await write(
      's.json',
      JSON.stringify(buildSnapshot({ run: RUN, runs: [], mutation: [], incidents: [] })),
    )
    const result = await run(
      ['dashboard', 'publish', '--snapshot', 's.json', '--data', 'qa-data'],
      cwd,
    )
    expect(result.stdout).toBe(`published ${RUN.id} (1 runs kept)\n`)
  })

  it('publishes a black-box evaluation with the workflow run identity (--eval)', async () => {
    await write('eval.json', JSON.stringify(EVAL_REPORT))
    const args = ['dashboard', 'publish', '--eval', 'eval.json', '--data', 'qa-data']
    const identity = ['--run-id', '900-1', '--sha', 'abcdef1', '--ref', 'main']
    const url = ['--run-url', 'https://github.com/o/r/actions/runs/900']
    expect(await run([...args, ...identity, ...url], cwd)).toEqual({
      exitCode: 0,
      stdout: 'published eval 900-1 (deterministic, 1 kept)\n',
    })
    const index = dashboardIndexSchema.parse(
      JSON.parse(await readFile(join(cwd, 'qa-data/index.json'), 'utf8')),
    )
    expect(index.runs).toEqual([])
    expect(index.blackbox?.[0]).toMatchObject({
      id: '900-1',
      url: 'https://github.com/o/r/actions/runs/900',
      findings: { confirmed: 2, suspected: 1, 'spec-question': 0 },
    })

    expect((await run(args, cwd)).stdout).toContain(
      'dashboard publish --eval needs --data, --run-id, --sha and --ref',
    )
    await write('bad-eval.json', JSON.stringify({ ...EVAL_REPORT, version: 2 }))
    const bad = await run(
      ['dashboard', 'publish', '--eval', 'bad-eval.json', '--data', 'qa-data', ...identity],
      cwd,
    )
    expect(bad.exitCode).toBe(1)
    expect(bad.stdout).toMatch(/^invalid eval report/)
    const unsafe = await run(
      [...args, '--run-id', '../x', '--sha', 'abcdef1', '--ref', 'main'],
      cwd,
    )
    expect(unsafe.exitCode).toBe(1)
    expect(unsafe.stdout).toMatch(/^invalid eval run/)
  })

  it('refuses an invalid snapshot without writing anything', async () => {
    await write('bad.json', JSON.stringify({ schemaVersion: 1, run: { id: '../../etc' } }))
    const result = await run(
      ['dashboard', 'publish', '--snapshot', 'bad.json', '--data', 'qa-data'],
      cwd,
    )
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toMatch(/^invalid snapshot/)
    await expect(readdir(join(cwd, 'qa-data'))).rejects.toThrow()
  })

  it('validates arguments', async () => {
    expect((await run(['dashboard', 'publish'], cwd)).stdout).toContain(
      'dashboard publish needs --snapshot',
    )
    expect(
      (await run(['dashboard', 'publish', '--snapshot', 'a', '--data', 'b', '--keep', '0'], cwd))
        .stdout,
    ).toContain('--keep must be ≥ 1 (got 0)')
    expect((await run(['dashboard', 'collect', '--pr', 'x'], cwd)).stdout).toContain(
      '--pr must be a positive number (got x)',
    )
  })
})
