import type { CoverageStatus, RequirementStatus, TraceReport } from '@aqf/core'

const ICON: Record<CoverageStatus | RequirementStatus, string> = {
  passed: '✅ passed',
  failed: '❌ failed',
  skipped: '⏭️ skipped',
  partial: '⚠️ partial',
  uncovered: '⬜ uncovered',
}

/** Escapes text for a Markdown table cell. */
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

/** Renders the trace report as GitHub-flavoured Markdown (PR comment / Job Summary). */
export function renderTraceMarkdown(report: TraceReport): string {
  const { summary } = report
  const lines: string[] = [
    '## 요구사항 추적성',
    '',
    `AC 커버리지 **${summary.coveredCriteria}/${summary.criteria} (${summary.criteriaCoverage}%)**` +
      ` · 실패 AC ${summary.failingCriteria}` +
      ` · 미커버 high AC ${summary.uncoveredHighPriorityCriteria}` +
      ` · 알 수 없는 참조 ${summary.unknownRefs}`,
    '',
    '| 요구사항 | 제목 | 우선순위 | 상태 | AC 커버 |',
    '|---|---|---|---|---|',
  ]

  for (const req of report.requirements) {
    const covered = req.criteria.filter((c) => c.status !== 'uncovered').length
    lines.push(
      `| ${req.id} | ${cell(req.title)} | ${req.priority} | ${ICON[req.status]} | ${covered}/${req.criteria.length} |`,
    )
  }

  for (const req of report.requirements) {
    lines.push('', `<details><summary>${req.id} ${cell(req.title)}</summary>`, '')
    lines.push('| AC | 내용 | 상태 | 테스트 |', '|---|---|---|---|')
    for (const criterion of req.criteria) {
      const tests = criterion.tests.map((t) => `${t.tool}: ${cell(t.name)}`).join('<br>') || '-'
      lines.push(
        `| ${criterion.id} | ${cell(criterion.text)} | ${ICON[criterion.status]} | ${tests} |`,
      )
    }
    if (req.unscopedTests.length > 0) {
      lines.push(
        '',
        `AC를 지정하지 않은 테스트 ${req.unscopedTests.length}개 (AC 커버리지에 포함되지 않음)`,
      )
    }
    lines.push('', '</details>')
  }

  if (report.unknownRefs.length > 0) {
    lines.push('', '### 알 수 없는 참조', '', '| 참조 | 이유 | 테스트 |', '|---|---|---|')
    for (const unknown of report.unknownRefs) {
      lines.push(
        `| ${unknown.ref} | ${unknown.reason} | ${unknown.test.tool}: ${cell(unknown.test.name)} |`,
      )
    }
  }

  return `${lines.join('\n')}\n`
}
