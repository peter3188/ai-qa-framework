import type {
  BlackboxEvalSummary,
  DashboardIndex,
  DashboardMetrics,
  EvalMetrics,
  RunSnapshot,
  RunSummary,
} from '@aqf/core'

/** Dashboard data for tests. Ids here are sample data, kept out of test titles on purpose. */
const metrics = (over: Partial<DashboardMetrics> = {}): DashboardMetrics => ({
  tests: 100,
  failedTests: 0,
  skippedTests: 0,
  flakyTests: 0,
  diffCoverage: 90,
  lineCoverage: 85,
  mutationScore: 70,
  criteriaCoverage: 95,
  selectedUnitTests: 12,
  totalUnitTests: 40,
  ...over,
})

const summary = (
  id: string,
  createdAt: string,
  over: Partial<RunSummary> = {},
  m: Partial<DashboardMetrics> = {},
): RunSummary => ({
  id,
  url: `https://github.com/o/r/actions/runs/${id}`,
  sha: `${id.replace(/\D/g, '')}abcdef0123`.slice(0, 40),
  ref: 'main',
  event: 'push',
  createdAt,
  passed: true,
  metrics: metrics(m),
  ...over,
})

export const RUNS = {
  latestMain: summary(
    '30-1',
    '2026-12-12T01:00:00.000Z',
    {},
    { lineCoverage: 86.5, mutationScore: 72 },
  ),
  pr: summary(
    '29-1',
    '2026-12-11T05:00:00.000Z',
    { ref: 'feature/x', event: 'pull_request', pr: 12, passed: false },
    { failedTests: 2, diffCoverage: 60 },
  ),
  olderMain: summary(
    '28-1',
    '2026-12-10T01:00:00.000Z',
    {},
    { lineCoverage: 85, mutationScore: 74 },
  ),
  oldestMain: summary(
    '27-1',
    '2026-12-09T01:00:00.000Z',
    {},
    { lineCoverage: null, mutationScore: 68 },
  ),
}

const evalMetrics = (over: Partial<EvalMetrics> = {}): EvalMetrics => ({
  recall: 0.8,
  recallHeldOut: 1,
  recallAny: 0.8,
  confirmedPrecision: 0.96,
  unmatchedRate: 0.09,
  controlFindingsPerRun: { confirmed: 0, suspected: 0, 'spec-question': 0 },
  redetectionRate: 1,
  reproductionRate: 0.73,
  verdictAccuracy: 1,
  cost: {
    runs: 21,
    steps: 3150,
    wallMs: 5_978_000,
    llmCalls: 0,
    tokens: 0,
    meanStepsPerRun: 150,
    stepsPerDetection: 200,
  },
  ...over,
})

const evaluation = (
  id: string,
  createdAt: string,
  policy: string,
  over: Partial<EvalMetrics> = {},
  ref = 'main',
): BlackboxEvalSummary => ({
  id,
  url: `https://github.com/o/r/actions/runs/${id}`,
  sha: 'abcdef0123',
  ref,
  createdAt,
  policy,
  environment: 'sample-shop',
  metrics: evalMetrics(over),
  findings: { confirmed: 40, suspected: 6, 'spec-question': 3 },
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
    {
      id: 'F16',
      kind: 'state',
      expected: 'confirmed',
      heldOut: false,
      repeats: 1,
      detected: 0,
      verdictCorrect: 0,
    },
  ],
})

export const EVALS = {
  latestDeterministic: evaluation('52-1', '2026-12-12T00:00:00.000Z', 'deterministic'),
  llm: evaluation('51-1', '2026-12-11T00:00:00.000Z', 'llm', {
    recall: 0.85,
    verdictAccuracy: 0.88,
    reproductionRate: 0.65,
    cost: {
      runs: 21,
      steps: 3150,
      wallMs: 15_914_000,
      llmCalls: 1048,
      tokens: 1_420_000,
      meanStepsPerRun: 150,
      stepsPerDetection: 180,
    },
  }),
  branch: evaluation('50-1', '2026-12-10T12:00:00.000Z', 'deterministic', { recall: 0.1 }, 'x'),
  olderDeterministic: evaluation('49-1', '2026-12-10T00:00:00.000Z', 'deterministic', {
    recall: 0.15,
    confirmedPrecision: null,
  }),
}

export const INDEX: DashboardIndex = {
  schemaVersion: 1,
  updatedAt: '2026-12-12T01:05:00.000Z',
  runs: [RUNS.latestMain, RUNS.pr, RUNS.olderMain, RUNS.oldestMain],
  blackbox: [EVALS.latestDeterministic, EVALS.llm, EVALS.branch, EVALS.olderDeterministic],
}

export function snapshotOf(run: RunSummary): RunSnapshot {
  const { passed, metrics: m, ...info } = run
  return {
    schemaVersion: 1,
    run: info,
    metrics: m,
    gate:
      passed === null
        ? null
        : {
            passed,
            rules: [
              {
                id: 'G2',
                title: '테스트 통과',
                level: 'error',
                status: passed ? 'passed' : 'failed',
                summary: passed ? '100건 모두 통과' : '2건 실패',
              },
              {
                id: 'G5',
                title: 'Diff coverage ≥ 80%',
                level: 'error',
                status: passed ? 'passed' : 'failed',
                summary: `${m.diffCoverage}%`,
              },
              { id: 'G9', title: 'Flaky 테스트', level: 'warn', status: 'passed', summary: '없음' },
            ],
          },
    requirements: [
      {
        id: 'REQ-001',
        title: '장바구니 수량 변경 검증',
        priority: 'high',
        status: 'partial',
        criteria: [
          {
            id: 'AC1',
            text: '수량은 1 이상 99 이하의 정수만 허용한다.',
            status: 'passed',
            tests: 3,
          },
          { id: 'AC2', text: '1 미만이면 오류를 표시한다.', status: 'uncovered', tests: 0 },
        ],
      },
    ],
    impact: {
      changedFiles: 3,
      fullRun: false,
      unitMode: 'selected',
      e2eMode: 'selected',
      selectedSpecs: 1,
      totalSpecs: 2,
      requirements: ['REQ-001'],
    },
    mutation: [
      { path: 'apps/sample-app/app/utils/cart.ts', score: 55.5, detected: 10, undetected: 8 },
      { path: 'packages/gate/src/rules.ts', score: 90, detected: 90, undetected: 10 },
    ],
    incidents: [
      {
        id: 'INC-2026-001',
        title: '수량에 소수가 입력됨',
        severity: 'sev2',
        status: 'resolved',
        occurredAt: '2026-03-02',
        tests: [
          {
            name: 'rejects decimals',
            status: 'passed',
            filePath: 'apps/sample-app/test/regression/a.test.ts',
          },
        ],
      },
      {
        id: 'INC-2026-003',
        title: '없는 상품의 수량 변경이 성공으로 처리됨',
        severity: 'sev4',
        status: 'open',
        occurredAt: '2026-12-12',
        tests: [],
      },
    ],
    flaky:
      m.flakyTests > 0
        ? [{ name: 'cart total', filePath: 'apps/sample-app/e2e/cart.spec.ts' }]
        : [],
  }
}
