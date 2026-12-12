import type { GateReport, GateRuleResult } from '@aqf/core'

/** Hidden marker used to find and update the gate's PR comment instead of adding new ones. */
export const COMMENT_MARKER = '<!-- aqf-quality-gate -->'

const ICON: Record<GateRuleResult['status'], Record<GateRuleResult['level'], string>> = {
  passed: { error: '✅', warn: '✅' },
  failed: { error: '❌', warn: '⚠️' },
  skipped: { error: '⏭️', warn: '⏭️' },
}

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

export interface RenderOptions {
  /** Link to the CI run, shown in the footer. */
  runUrl?: string
}

/** Renders the gate result for the PR comment and the Job Summary. */
export function renderGateMarkdown(report: GateReport, options: RenderOptions = {}): string {
  const blocking = report.rules.filter((r) => r.status === 'failed' && r.level === 'error')
  const warnings = report.rules.filter((r) => r.status === 'failed' && r.level === 'warn')
  const headline = report.passed
    ? `## ✅ Quality Gate 통과${warnings.length > 0 ? ` (경고 ${warnings.length})` : ''}`
    : `## ❌ Quality Gate 실패 — 차단 ${blocking.length}건`

  const { metrics } = report
  const lines = [
    COMMENT_MARKER,
    headline,
    '',
    `Diff coverage **${metrics.diffCoverage ?? '-'}${metrics.diffCoverage === null ? '' : '%'}**` +
      ` · 전체 라인 ${metrics.lineCoverage ?? '-'}${metrics.lineCoverage === null ? '' : '%'}` +
      ` · Mutation ${metrics.mutationScore ?? '-'}${metrics.mutationScore === null ? '' : '%'}` +
      ` · 테스트 ${metrics.tests} (실패 ${metrics.failedTests}, flaky ${metrics.flakyTests})`,
    '',
    '| | 규칙 | 수준 | 결과 |',
    '|---|---|---|---|',
    ...report.rules.map(
      (r) =>
        `| ${ICON[r.status][r.level]} | ${r.id} ${cell(r.title)} | ${r.level} | ${cell(r.summary)} |`,
    ),
  ]

  for (const rule of [
    ...blocking,
    ...warnings,
    ...report.rules.filter((r) => r.status === 'passed'),
  ]) {
    if (rule.details.length === 0) continue
    const open = rule.status === 'failed' ? ' open' : ''
    lines.push('', `<details${open}><summary>${rule.id} ${rule.title}</summary>`, '')
    lines.push(...rule.details.map((d) => `- ${d}`), '', '</details>')
  }

  if (options.runUrl) lines.push('', `[CI 실행 보기](${options.runUrl})`)
  return `${lines.join('\n')}\n`
}
