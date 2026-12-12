import type { DashboardIndex, DashboardMetrics, RunSnapshot, RunSummary } from '@aqf/core'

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

export const INDEX: DashboardIndex = {
  schemaVersion: 1,
  updatedAt: '2026-12-12T01:05:00.000Z',
  runs: [RUNS.latestMain, RUNS.pr, RUNS.olderMain, RUNS.oldestMain],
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
