import {
  CONTROL_SCENARIO,
  evalReportSchema,
  type EvalFaultResult,
  type EvalMetrics,
  type EvalReport,
  type EvalRun,
  type ExplorationRun,
  type Fault,
  type FaultCatalog,
} from '@aqf/core'

/*
 * Evaluation of the explorer against a fault-injected target (docs/blackbox-qa.md §10):
 * which findings are the injected fault, and the detection, precision and cost metrics.
 */

/** The scenarios of a catalog in a fixed order: the control build first, then every fault. */
export function scenarios(catalog: FaultCatalog, only?: readonly string[]): string[] {
  const ids = catalog.faults.map((f) => f.id).filter((id) => !only || only.includes(id))
  return [CONTROL_SCENARIO, ...ids]
}

/** Scenario `index` belongs to shard `k` of `n` (1-based) when index % n === k - 1. */
export function shard<T>(items: readonly T[], k: number, n: number): T[] {
  return items.filter((_, index) => index % n === k - 1)
}

type FindingLike = Pick<EvalRun['findings'][number], 'oracle' | 'url' | 'actual'>

/** Whether a finding is the fault: one of its oracles reported it and the patterns match. */
export function matchesFault(fault: Fault, finding: FindingLike): boolean {
  const { oracles, url, actual } = fault.detect
  if (!oracles.includes(finding.oracle)) return false
  if (url !== undefined) {
    const pattern = new RegExp(url)
    if (!pattern.test(finding.url) && !pattern.test(finding.actual)) return false
  }
  return actual === undefined || new RegExp(actual).test(finding.actual)
}

/** Manual decisions for findings the signatures get wrong: finding id → fault id, or null. */
export type Labels = Readonly<Record<string, string | null>>

/** The evaluation record of one exploration: in a fault run only that fault can match. */
export function evalRunOf(
  scenario: string,
  repeat: number,
  run: ExplorationRun,
  catalog: FaultCatalog,
  labels: Labels = {},
): EvalRun {
  const fault = catalog.faults.find((f) => f.id === scenario)
  return {
    scenario,
    repeat,
    runId: run.id,
    stopReason: run.stopReason,
    usage: run.usage,
    coverage: run.coverage,
    findings: run.findings.map((f) => {
      const finding = { oracle: f.oracle, url: f.url, actual: f.actual }
      const label = labels[f.id]
      const matched =
        label !== undefined ? label : fault && matchesFault(fault, finding) ? fault.id : null
      return { id: f.id, verdict: f.verdict, ...finding, matched, reproduction: f.reproduction }
    }),
  }
}

const ratio = (part: number, whole: number) => (whole === 0 ? null : part / whole)
const round = (value: number | null) => (value === null ? null : Math.round(value * 1000) / 1000)

/** Per-fault and overall metrics of a set of evaluation runs (docs/blackbox-qa.md §10.3). */
export function summarize(
  catalog: FaultCatalog,
  runs: readonly EvalRun[],
  meta: { environment: string; policy: string; generatedAt: string },
): EvalReport {
  const faultRuns = runs.filter((r) => r.scenario !== CONTROL_SCENARIO)
  const controlRuns = runs.filter((r) => r.scenario === CONTROL_SCENARIO)
  const detects = (run: EvalRun) => run.findings.some((f) => f.matched === run.scenario)

  const faults: EvalFaultResult[] = catalog.faults
    .map((fault) => {
      const own = faultRuns.filter((r) => r.scenario === fault.id)
      return {
        id: fault.id,
        kind: fault.kind,
        expected: fault.expected,
        heldOut: fault.heldOut,
        repeats: own.length,
        detected: own.filter(detects).length,
        verdictCorrect: own.filter((r) =>
          r.findings.some((f) => f.matched === fault.id && f.verdict === fault.expected),
        ).length,
      }
    })
    .filter((f) => f.repeats > 0)

  const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0)
  const heldOut = faults.filter((f) => f.heldOut)
  const detectedOnce = faults.filter((f) => f.detected > 0)
  const faultFindings = faultRuns.flatMap((r) => r.findings)
  const confirmed = faultFindings.filter((f) => f.verdict === 'confirmed')
  const perControlRun = (verdict: EvalRun['findings'][number]['verdict']) =>
    round(
      ratio(
        sum(controlRuns.map((r) => r.findings.filter((f) => f.verdict === verdict).length)),
        controlRuns.length,
      ),
    )
  const detectedRuns = sum(faults.map((f) => f.detected))
  const replayed = runs
    .flatMap((r) => r.findings)
    .filter((f) => f.reproduction !== undefined && f.reproduction.attempts > 0)
  const reproducedAll = (f: EvalRun['findings'][number]) =>
    f.reproduction !== undefined && f.reproduction.reproduced === f.reproduction.attempts
  const steps = sum(runs.map((r) => r.usage.steps))

  const metrics: EvalMetrics = {
    recall: round(ratio(detectedRuns, faultRuns.length)),
    recallHeldOut: round(
      ratio(sum(heldOut.map((f) => f.detected)), sum(heldOut.map((f) => f.repeats))),
    ),
    recallAny: round(ratio(detectedOnce.length, faults.length)),
    confirmedPrecision: round(
      ratio(confirmed.filter((f) => f.matched !== null).length, confirmed.length),
    ),
    unmatchedRate: round(
      ratio(faultFindings.filter((f) => f.matched === null).length, faultFindings.length),
    ),
    controlFindingsPerRun: {
      confirmed: perControlRun('confirmed'),
      suspected: perControlRun('suspected'),
      'spec-question': perControlRun('spec-question'),
    },
    redetectionRate: round(
      ratio(sum(detectedOnce.map((f) => f.detected)), sum(detectedOnce.map((f) => f.repeats))),
    ),
    // Reported findings that were replayed: how many came back on every replay (§10.3).
    reproductionRate: round(ratio(replayed.filter(reproducedAll).length, replayed.length)),
    verdictAccuracy: round(ratio(sum(faults.map((f) => f.verdictCorrect)), detectedRuns)),
    cost: {
      runs: runs.length,
      steps,
      wallMs: sum(runs.map((r) => r.usage.wallMs)),
      llmCalls: sum(runs.map((r) => r.usage.llmCalls)),
      tokens: sum(runs.map((r) => r.usage.tokens)),
      meanStepsPerRun: round(ratio(steps, runs.length)),
      stepsPerDetection: round(ratio(steps, detectedRuns)),
    },
  }
  return evalReportSchema.parse({ version: 1, ...meta, runs, faults, metrics })
}

const pct = (value: number | null) => (value === null ? '—' : `${Math.round(value * 100)}%`)
const num = (value: number | null) => (value === null ? '—' : String(value))

/** Markdown summary for the job summary and the PR (Korean, like the other reports). */
export function renderEvalMarkdown(report: EvalReport): string {
  const m = report.metrics
  const lines = [
    `## 블랙박스 평가 (${report.environment}, ${report.policy})`,
    '',
    '| 지표 | 값 |',
    '|---|---|',
    `| 탐지율 (실행 기준) | ${pct(m.recall)} |`,
    `| 탐지율 (평가 전용 결함) | ${pct(m.recallHeldOut)} |`,
    `| 한 번이라도 탐지한 결함 | ${pct(m.recallAny)} |`,
    `| 확정 정확도 | ${pct(m.confirmedPrecision)} |`,
    `| 결함 실행의 매칭 안 된 발견 비율 | ${pct(m.unmatchedRate)} |`,
    `| 대조군 실행당 발견 (확정 / 의심 / 기획 확인) | ${num(m.controlFindingsPerRun.confirmed)} / ${num(m.controlFindingsPerRun.suspected)} / ${num(m.controlFindingsPerRun['spec-question'])} |`,
    `| 재탐지율 (반복 간) | ${pct(m.redetectionRate)} |`,
    `| 재현율 (재실행) | ${m.reproductionRate === null ? '재실행한 발견 없음' : pct(m.reproductionRate)} |`,
    `| 판정 정확도 | ${pct(m.verdictAccuracy)} |`,
    `| 비용 | 실행 ${m.cost.runs}회 · 단계 ${m.cost.steps} (실행당 ${num(m.cost.meanStepsPerRun)}) · ${Math.round(m.cost.wallMs / 1000)}초 · LLM 호출 ${m.cost.llmCalls} · 토큰 ${m.cost.tokens} |`,
    '',
    '| 결함 | 종류 | 기대 판정 | 탐지 | 판정 일치 |',
    '|---|---|---|---|---|',
    ...report.faults.map(
      (f) =>
        `| ${f.id}${f.heldOut ? ' (평가 전용)' : ''} | ${f.kind} | ${f.expected} | ${f.detected}/${f.repeats} | ${f.verdictCorrect}/${f.repeats} |`,
    ),
  ]
  const noise = (title: string, findings: readonly EvalRun['findings'][number][]) => {
    const counts = new Map<string, number>()
    for (const f of findings) {
      const key = `${f.verdict} · ${f.oracle}: ${f.actual.replaceAll('|', '\\|').slice(0, 120)}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    if (counts.size === 0) return []
    const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10)
    return ['', `### ${title}`, '', ...top.map(([key, count]) => `- ${count}회 — ${key}`)]
  }
  lines.push(
    ...noise(
      '대조군(결함 없음)의 발견 — 모두 오탐',
      report.runs.filter((r) => r.scenario === CONTROL_SCENARIO).flatMap((r) => r.findings),
    ),
    ...noise(
      '결함 실행에서 매칭되지 않은 발견 (상위 10)',
      report.runs
        .filter((r) => r.scenario !== CONTROL_SCENARIO)
        .flatMap((r) => r.findings.filter((f) => f.matched === null)),
    ),
  )
  return `${lines.join('\n')}\n`
}
