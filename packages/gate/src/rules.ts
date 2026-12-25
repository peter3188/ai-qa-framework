import { matchesGlob } from 'node:path'
import {
  inTraceScope,
  mutationScore as scoreOf,
  traceRefsOf,
  type Finding,
  type Mutant,
  type MutationRun,
  type GateRuleResult,
  type ImpactConfig,
  type ImpactReport,
  type QaConfig,
  type QuarantineEntry,
  type TestCase,
  type TestRunResult,
  type TraceReport,
} from '@aqf/core'
import type { FileDiff } from './diff.ts'
import { dayOf, expiredQuarantine, quarantineOf } from './flaky.ts'
import { lineCoverage, ratio, type LineCoverage } from './lcov.ts'

export interface GateContext {
  thresholds: QaConfig['gate']
  impactConfig: ImpactConfig
  /** Test files whose INC references count (QaConfig.trace.testFiles). Default: all. */
  traceTestFiles?: readonly string[]
  /** CI job → result (`success`, `failure`, `cancelled`, `skipped`). */
  jobs: Readonly<Record<string, string>>
  runs: readonly TestRunResult[]
  /** Undefined when no coverage report was given. */
  coverage?: LineCoverage
  /** Workspaces (`apps/web`) that produced a coverage report. */
  coverageWorkspaces?: readonly string[]
  /** Undefined when there is no base to diff against (e.g. first push). */
  diff?: readonly FileDiff[]
  trace?: TraceReport
  impact?: ImpactReport
  /** Normalized Stryker results. Undefined when mutation testing did not run. */
  mutation?: readonly MutationRun[]
  /** Line coverage (0–100) of the base branch, when known. */
  baselineLineCoverage?: number
  /** qa.config `flaky.quarantine`. */
  quarantine?: readonly QuarantineEntry[]
  /** `YYYY-MM-DD` used for quarantine end dates (evaluateGate fills it from `now`). */
  today?: string
  /**
   * Black-box findings (`qa explore` findings.json, track B6) and the finding ids that incident
   * documents already mention (promoted by `qa explore promote`). Undefined: G11/G12 skipped.
   */
  explore?: { findings: readonly Finding[]; promoted: ReadonlySet<string> }
}

type Rule = (ctx: GateContext) => GateRuleResult

const MAX_DETAILS = 20
const limit = (items: string[]) =>
  items.length > MAX_DETAILS
    ? [...items.slice(0, MAX_DETAILS), `… 외 ${items.length - MAX_DETAILS}건`]
    : items

const result = (
  id: string,
  title: string,
  level: 'error' | 'warn',
  status: GateRuleResult['status'],
  summary: string,
  details: string[] = [],
): GateRuleResult => ({ id, title, level, status, summary, details: limit(details) })

/** Test file = matches a unit/E2E pattern inside some workspace (`apps/x/test/a.test.ts`). */
export function isTestFile(path: string, config: ImpactConfig): boolean {
  return [...config.unitTests, ...config.e2eTests].some((pattern) =>
    matchesGlob(path, `*/*/${pattern}`),
  )
}

const OK = new Set(['success', 'skipped'])

/** G0: jobs that are not covered by a more specific rule. */
export const pipelineJobs: Rule = ({ jobs }) => {
  const others = Object.entries(jobs).filter(([name]) => !['static', 'unit', 'e2e'].includes(name))
  const failed = others.filter(([, status]) => !OK.has(status))
  if (others.length === 0)
    return result('G0', 'CI 잡', 'error', 'skipped', '잡 결과가 전달되지 않음')
  return failed.length === 0
    ? result('G0', 'CI 잡', 'error', 'passed', `${others.map(([n]) => n).join(', ')} 성공`)
    : result(
        'G0',
        'CI 잡',
        'error',
        'failed',
        `${failed.length}개 잡 실패`,
        failed.map(([name, status]) => `${name}: ${status}`),
      )
}

/** G1: lint, format, typecheck, requirement lint and package boundaries (static job). */
export const staticChecks: Rule = ({ jobs }) => {
  const status = jobs.static
  if (status === undefined)
    return result('G1', 'Lint / Typecheck', 'error', 'skipped', 'static 잡 결과 없음')
  return status === 'success'
    ? result(
        'G1',
        'Lint / Typecheck',
        'error',
        'passed',
        'lint · format · typecheck · req lint · 패키지 경계 통과',
      )
    : result('G1', 'Lint / Typecheck', 'error', 'failed', `static 잡: ${status}`)
}

/** Failed tests split into counted failures and quarantined ones (qa.config `flaky.quarantine`). */
function failures(ctx: GateContext) {
  const today = ctx.today ?? dayOf(new Date())
  const counted: string[] = []
  const quarantined: string[] = []
  for (const run of ctx.runs) {
    for (const test of run.results.tests.filter((t: TestCase) => t.status === 'failed')) {
      const label = `${run.results.tool.name}: ${test.filePath ?? '?'} — ${test.name}`
      const entry = quarantineOf(test, ctx.quarantine ?? [], today)
      if (entry) quarantined.push(`격리됨 (~${entry.until}, ${entry.issue}): ${label}`)
      else counted.push(label)
    }
  }
  return { counted, quarantined }
}

/** G2: every executed test passed (quarantined failures aside) and the test jobs finished. */
export const testsPass: Rule = (ctx) => {
  const { runs, jobs } = ctx
  const { counted: failed, quarantined } = failures(ctx)
  const jobFailures = ['unit', 'e2e']
    .filter((name) => jobs[name] !== undefined && !OK.has(jobs[name] as string))
    .map((name) => `${name} 잡: ${jobs[name]}`)
  const total = runs.reduce((sum, run) => sum + run.results.tests.length, 0)
  if (failed.length > 0 || jobFailures.length > 0) {
    return result('G2', '테스트 통과', 'error', 'failed', `실패 ${failed.length}건 / ${total}건`, [
      ...jobFailures,
      ...failed,
    ])
  }
  const summary =
    total === 0
      ? '실행된 테스트 없음'
      : quarantined.length > 0
        ? `${total}건 통과 (격리된 테스트 ${quarantined.length}건 실패는 G9 참고)`
        : `${total}건 모두 통과`
  return result('G2', '테스트 통과', 'error', 'passed', summary)
}

const INC_ID = /INC-\d{4}-\d{3,}/g

/** G3: incident regression tests are never removed, skipped or failing. */
export const incidentProtection: Rule = ({ runs, diff, impactConfig, traceTestFiles }) => {
  const inScope = (path: string | undefined) =>
    !traceTestFiles || (path !== undefined && inTraceScope(path, traceTestFiles, matchesGlob))
  const problems: string[] = []
  let incidentTests = 0
  for (const run of runs) {
    for (const test of run.results.tests) {
      if (!inScope(test.filePath)) continue
      const ids = traceRefsOf(test).filter((r) => r.id.startsWith('INC-'))
      if (ids.length === 0) continue
      incidentTests++
      if (test.status !== 'passed') {
        problems.push(`${ids.map((r) => r.id).join(', ')} 테스트가 ${test.status}: ${test.name}`)
      }
    }
  }
  if (diff) {
    const added = new Set(diff.flatMap((f) => f.added.flatMap((l) => l.text.match(INC_ID) ?? [])))
    for (const file of diff.filter((f) => isTestFile(f.path, impactConfig) && inScope(f.path))) {
      for (const line of file.removed) {
        for (const id of line.text.match(INC_ID) ?? []) {
          if (!added.has(id))
            problems.push(`${file.path}: ${id} 참조가 삭제됨 (원래 ${line.line}행)`)
        }
      }
    }
  }
  if (problems.length > 0) {
    return result(
      'G3',
      '장애 회귀 테스트 보호',
      'error',
      'failed',
      `${problems.length}건 위반`,
      problems,
    )
  }
  return result(
    'G3',
    '장애 회귀 테스트 보호',
    'error',
    'passed',
    incidentTests === 0 ? '장애 회귀 테스트 없음' : `장애 회귀 테스트 ${incidentTests}건 통과`,
  )
}

const ONLY = /\b(?:it|test|describe|suite)\.only\s*\(/
const SKIP = /\b(?:it|test|describe|suite)\.(?:skip(?:If)?|fixme)\s*\(|\bx(?:it|describe)\s*\(/
const REASON = /#\d+|https?:\/\/\S+/
/** Blanks string literals so `".only("` in test data is not mistaken for code. */
const withoutStrings = (code: string) => code.replace(/(['"`])(?:\\.|(?!\1)[^\\\n])*\1/g, '""')

/** G4: no focused tests, and every new skip carries an issue link (same or previous line). */
export const focusAndSkip: Rule = ({ diff, impactConfig }) => {
  if (!diff)
    return result('G4', '.only / 사유 없는 skip', 'error', 'skipped', '비교할 기준 커밋 없음')
  const problems: string[] = []
  for (const file of diff.filter((f) => isTestFile(f.path, impactConfig))) {
    const byLine = new Map(file.added.map((l) => [l.line, l.text]))
    for (const { line, text } of file.added) {
      const code = withoutStrings(text)
      if (ONLY.test(code)) problems.push(`${file.path}:${line} .only 사용`)
      if (SKIP.test(code) && !REASON.test(text) && !REASON.test(byLine.get(line - 1) ?? '')) {
        problems.push(`${file.path}:${line} 이슈 링크(#123 또는 URL) 없는 skip`)
      }
    }
  }
  return problems.length > 0
    ? result('G4', '.only / 사유 없는 skip', 'error', 'failed', `${problems.length}건`, problems)
    : result(
        'G4',
        '.only / 사유 없는 skip',
        'error',
        'passed',
        '새로 추가된 .only / 사유 없는 skip 없음',
      )
}

/** `[3,4,5,9]` → `3-5, 9` */
export function lineRanges(lines: readonly number[]): string {
  const sorted = [...lines].sort((a, b) => a - b)
  const parts: string[] = []
  for (let i = 0; i < sorted.length;) {
    let j = i
    while (j + 1 < sorted.length && (sorted[j + 1] as number) === (sorted[j] as number) + 1) j++
    parts.push(i === j ? `${sorted[i]}` : `${sorted[i]}-${sorted[j]}`)
    i = j + 1
  }
  return parts.join(', ')
}

/** Changed lines that the coverage report instruments, and how many of them are hit. */
export function diffCoverage(diff: readonly FileDiff[], coverage: LineCoverage) {
  const uncovered: { path: string; lines: number[] }[] = []
  let covered = 0
  let total = 0
  for (const file of diff) {
    const lines = coverage.get(file.path)
    if (!lines) continue
    const missing: number[] = []
    for (const { line } of file.added) {
      const hits = lines.get(line)
      if (hits === undefined) continue
      total++
      if (hits > 0) covered++
      else missing.push(line)
    }
    if (missing.length > 0) uncovered.push({ path: file.path, lines: missing })
  }
  return { ...ratio(covered, total), uncovered }
}

// Web and the native platforms of docs/multiplatform.md (Kotlin/Java, Swift, C#).
const SOURCE = /\.(?:[cm]?[jt]sx?|vue|kt|java|swift|cs)$/
const CONFIG = /(?:^|\/)[^/]*\.config\.[cm]?[jt]s$|\.d\.ts$|(?:^|\/)Package\.swift$/

/**
 * Changed source files in a workspace that produced no coverage report at all — e.g. Vitest
 * skipped the report, or the workspace has no tests. Their lines must not silently drop out.
 */
export function unmeasuredSources(
  diff: readonly FileDiff[],
  coverage: LineCoverage,
  workspaces: readonly string[],
  impactConfig: ImpactConfig,
): string[] {
  return (
    diff
      .filter((f) => f.added.length > 0 && SOURCE.test(f.path) && !CONFIG.test(f.path))
      // `impact.ignore`: files that select no tests (docs, fixtures with their own workflow).
      .filter((f) => !impactConfig.ignore.some((glob) => matchesGlob(f.path, glob)))
      .filter((f) => !isTestFile(f.path, impactConfig) && !coverage.has(f.path))
      .filter((f) => {
        const workspace = f.path.split('/').slice(0, 2).join('/')
        return f.path.split('/').length > 2 && !workspaces.includes(workspace)
      })
      .map((f) => f.path)
  )
}

/** G5: coverage of the lines this change added or modified. */
export const diffCoverageRule: Rule = ({
  diff,
  coverage,
  coverageWorkspaces,
  thresholds,
  impactConfig,
}) => {
  const title = `Diff coverage ≥ ${thresholds.diffCoverage}%`
  if (!diff) return result('G5', title, 'error', 'skipped', '비교할 기준 커밋 없음')
  if (!coverage) return result('G5', title, 'error', 'failed', '커버리지 리포트(lcov)가 없음')
  if (coverageWorkspaces) {
    const missing = unmeasuredSources(diff, coverage, coverageWorkspaces, impactConfig)
    if (missing.length > 0) {
      return result(
        'G5',
        title,
        'error',
        'failed',
        `커버리지 리포트가 없는 워크스페이스의 소스 변경 ${missing.length}개`,
        missing.map((path) => `${path}: 이 워크스페이스의 coverage/lcov.info 없음`),
      )
    }
  }
  const measured = diffCoverage(diff, coverage)
  if (measured.percent === null) {
    return result(
      'G5',
      title,
      'error',
      'passed',
      '측정 대상 변경 라인 없음 (테스트·설정·문서만 변경)',
    )
  }
  const summary = `${measured.percent}% (${measured.covered}/${measured.total}줄)`
  const details = measured.uncovered.map((u) => `${u.path}: ${lineRanges(u.lines)}행 미커버`)
  return measured.percent >= thresholds.diffCoverage
    ? result('G5', title, 'error', 'passed', summary, details)
    : result('G5', title, 'error', 'failed', summary, details)
}

/** G6: overall line coverage must not drop more than the allowed amount. */
export const overallCoverage: Rule = ({ coverage, baselineLineCoverage, thresholds }) => {
  const title = '전체 라인 커버리지'
  if (!coverage) return result('G6', title, 'warn', 'skipped', '커버리지 리포트(lcov)가 없음')
  const current = lineCoverage(coverage)
  const value = current.percent === null ? '측정 대상 없음' : `${current.percent}%`
  if (baselineLineCoverage === undefined || current.percent === null) {
    return result(
      'G6',
      title,
      'warn',
      'skipped',
      `${value} (기준선 없음: --baseline으로 qa-data index.json 전달)`,
    )
  }
  const drop = Math.round((baselineLineCoverage - current.percent) * 10) / 10
  const summary = `${value} (기준선 ${baselineLineCoverage}%, 변화 ${drop > 0 ? '-' : '+'}${Math.abs(drop)}%p)`
  return drop > thresholds.maxCoverageDropPercentPoints
    ? result('G6', title, 'warn', 'failed', summary)
    : result('G6', title, 'warn', 'passed', summary)
}

/**
 * Mutants this change is responsible for: those on added lines of changed files.
 * Without a diff (push to main), every mutant counts.
 */
export function changedMutants(
  runs: readonly MutationRun[],
  diff: readonly FileDiff[] | undefined,
): (Mutant & { path: string })[] {
  const added = diff && new Map(diff.map((f) => [f.path, new Set(f.added.map((l) => l.line))]))
  return runs.flatMap((run) =>
    run.files.flatMap((file) =>
      file.mutants
        .filter((m) => !added || added.get(file.path)?.has(m.line))
        .map((m) => ({ ...m, path: file.path })),
    ),
  )
}

/** G7: mutation score of the changed code (Phase 5: blocking). */
export const mutationScore: Rule = ({ mutation, diff, thresholds }) => {
  const title = `Mutation score ≥ ${thresholds.mutationScoreBreak}%`
  if (!mutation || mutation.length === 0) {
    return result('G7', title, 'error', 'skipped', 'mutation 리포트 없음 (변경된 소스 없음)')
  }
  const mutants = changedMutants(mutation, diff)
  const { detected, undetected, score } = scoreOf(mutants)
  if (score === null) return result('G7', title, 'error', 'passed', '변경된 줄에 mutant 없음')
  const survivors = mutants
    .filter((m) => m.status === 'Survived' || m.status === 'NoCoverage')
    .sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line)
  const shown = survivors
    .slice(0, 5)
    .map(
      (m) =>
        `${m.path}:${m.line} ${m.mutator}${m.replacement ? ` → \`${m.replacement.replace(/`/g, "'").slice(0, 60)}\`` : ''}` +
        (m.status === 'NoCoverage' ? ' (테스트가 실행하지 않음)' : ' (살아남음)'),
    )
  const details =
    survivors.length > 5 ? [...shown, `… 살아남은 mutant ${survivors.length - 5}개 더`] : shown
  const target =
    score >= thresholds.mutationScoreTarget ? '' : ` · 목표 ${thresholds.mutationScoreTarget}% 미만`
  const summary = `${score}% (${detected}/${detected + undetected} 탐지)${target}`
  return score >= thresholds.mutationScoreBreak
    ? result('G7', title, 'error', 'passed', summary, details)
    : result('G7', title, 'error', 'failed', summary, details)
}

/** G8: high-priority acceptance criteria of the affected requirements are covered. */
export const highPriorityCriteria: Rule = ({ trace, impact }) => {
  const title = '영향 REQ의 high AC 커버'
  if (!trace) return result('G8', title, 'warn', 'skipped', '추적성 리포트 없음')
  const scope =
    impact && impact.unit.mode !== 'all' ? new Set(impact.requirements.map((r) => r.id)) : undefined
  const uncovered = trace.requirements
    .filter((req) => req.priority === 'high' && (!scope || scope.has(req.id)))
    .flatMap((req) =>
      req.criteria
        .filter((c) => c.status === 'uncovered')
        .map((c) => `${req.id}:${c.id} ${c.text}`),
    )
  const where = scope ? `영향 REQ ${scope.size}개` : '전체 REQ'
  return uncovered.length > 0
    ? result(
        'G8',
        title,
        'warn',
        'failed',
        `${where} 중 미커버 high AC ${uncovered.length}개`,
        uncovered,
      )
    : result('G8', title, 'warn', 'passed', `${where}의 high AC 모두 커버`)
}

/** G9: flaky tests — passed only after a retry, quarantined failures, expired quarantine. */
export const flakyTests: Rule = (ctx) => {
  const today = ctx.today ?? dayOf(new Date())
  const retried = ctx.runs.flatMap((run) =>
    run.results.tests
      .filter((t) => t.flaky)
      .map((t) => `재시도 후 통과: ${run.results.tool.name}: ${t.filePath ?? '?'} — ${t.name}`),
  )
  const { quarantined } = failures(ctx)
  const expired = expiredQuarantine(ctx.quarantine ?? [], today).map(
    (e) => `격리 기한 지남 (${e.until}, ${e.issue}): ${e.name} — 고치거나 기한을 연장하세요`,
  )
  const active = (ctx.quarantine ?? []).length - expired.length
  const problems = [...retried, ...quarantined, ...expired]
  if (problems.length === 0) {
    return result(
      'G9',
      'Flaky 테스트',
      'warn',
      'passed',
      active > 0 ? `없음 (격리 중 ${active}건)` : '없음',
    )
  }
  const parts = [
    retried.length > 0 ? `재시도 후 통과 ${retried.length}건` : '',
    quarantined.length > 0 ? `격리된 실패 ${quarantined.length}건` : '',
    expired.length > 0 ? `기한 지난 격리 ${expired.length}건` : '',
  ].filter(Boolean)
  return result('G9', 'Flaky 테스트', 'warn', 'failed', parts.join(', '), problems)
}

/** G10: package boundaries — enforced by ESLint inside the static job (G1). */
export const architecture: Rule = ({ jobs }) =>
  jobs.static === 'success'
    ? result('G10', '아키텍처 규칙', 'error', 'passed', 'ESLint 패키지 경계 규칙 통과 (ADR-012)')
    : // The static job runs lint, format and typecheck together, so a failure there does not
      // tell whether the boundaries broke. G1 already blocks; do not report a guess here.
      result(
        'G10',
        '아키텍처 규칙',
        'error',
        'skipped',
        'static 잡이 성공하지 않아 판정 불가 (G1 참고)',
      )

const describeFinding = (f: Finding) =>
  `${f.id} ${f.title}${f.refs.length > 0 ? ` (${f.refs.join(', ')})` : ''} — ${f.url}`

/**
 * G11: confirmed black-box findings (docs/blackbox-qa.md §5.3: deterministic oracle + every replay
 * reproduced). Warn only (CLAUDE.md §7: promotion to error is a separate PR with qa-strategy.md).
 */
export const blackboxConfirmed: Rule = ({ explore }) => {
  const title = '블랙박스 확정 결함'
  if (!explore) {
    return result('G11', title, 'warn', 'skipped', '블랙박스 탐색 결과 없음 (qa gate --explore)')
  }
  const confirmed = explore.findings.filter((f) => f.verdict === 'confirmed')
  const others = (verdict: Finding['verdict']) =>
    explore.findings.filter((f) => f.verdict === verdict).length
  const rest = `의심 ${others('suspected')}건 · 기획 확인 ${others('spec-question')}건`
  return confirmed.length === 0
    ? result('G11', title, 'warn', 'passed', `확정 결함 없음 (${rest})`)
    : result(
        'G11',
        title,
        'warn',
        'failed',
        `확정 결함 ${confirmed.length}건 (${rest})`,
        confirmed.map(describeFinding),
      )
}

/** G12: confirmed findings that no incident document mentions yet (track B5 `qa explore promote`). */
export const blackboxPromotion: Rule = ({ explore }) => {
  const title = '확정 결함의 회귀 전환'
  if (!explore) {
    return result('G12', title, 'warn', 'skipped', '블랙박스 탐색 결과 없음 (qa gate --explore)')
  }
  const confirmed = explore.findings.filter((f) => f.verdict === 'confirmed')
  const waiting = confirmed.filter((f) => !explore.promoted.has(f.id))
  if (confirmed.length === 0) return result('G12', title, 'warn', 'passed', '확정 결함 없음')
  return waiting.length === 0
    ? result(
        'G12',
        title,
        'warn',
        'passed',
        `확정 결함 ${confirmed.length}건 모두 장애 문서로 전환됨`,
      )
    : result(
        'G12',
        title,
        'warn',
        'failed',
        `전환 대기 ${waiting.length}건 / 확정 ${confirmed.length}건`,
        waiting.map((f) => `${describeFinding(f)} → qa explore promote --finding ${f.id}`),
      )
}

export const RULES: readonly Rule[] = [
  pipelineJobs,
  staticChecks,
  testsPass,
  incidentProtection,
  focusAndSkip,
  diffCoverageRule,
  overallCoverage,
  mutationScore,
  highPriorityCriteria,
  flakyTests,
  architecture,
  blackboxConfirmed,
  blackboxPromotion,
]
