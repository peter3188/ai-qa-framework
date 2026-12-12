import type { ImpactReport, SelectionMode } from '@aqf/core'
import type { VerifyResult } from './verify.ts'

const MODE: Record<SelectionMode, string> = {
  all: '전체 실행',
  selected: '선택 실행',
  none: '실행 안 함',
}

const code = (text: string) => `\`${text.replace(/`/g, "'")}\``

/** Renders the impact report for a PR comment / Job Summary. */
export function renderImpactMarkdown(report: ImpactReport, verify?: VerifyResult): string {
  const lines = [
    '## 변경 영향 분석',
    '',
    `기준 ${code(report.base)} → ${code(report.head)} · 변경 파일 ${report.changedFiles.length}개 · ` +
      `영향 파일 ${report.affectedFiles.length}개`,
    '',
    `- Unit: **${MODE[report.unit.mode]}**`,
    `- E2E: **${MODE[report.e2e.mode]}**`,
    `- 영향 요구사항: ${report.requirements.map((r) => r.id).join(', ') || '없음'}`,
  ]

  if (report.fullRunReasons.length > 0) {
    lines.push('', '### 전체 실행 사유', '')
    for (const reason of report.fullRunReasons)
      lines.push(`- ${code(reason.file)}: ${reason.reason}`)
  }

  lines.push('', '| 종류 | 워크스페이스 | 모드 | 파일 |', '|---|---|---|---|')
  for (const project of report.unit.projects) {
    const files = project.mode === 'all' ? '(전체)' : project.tests.map(code).join('<br>') || '-'
    lines.push(`| unit | ${project.dir} | ${MODE[project.mode]} | ${files} |`)
  }
  for (const project of report.e2e.projects) {
    const files = project.mode === 'all' ? '(전체)' : project.specs.map(code).join('<br>') || '-'
    lines.push(`| e2e | ${project.dir} | ${MODE[project.mode]} | ${files} |`)
  }

  if (report.e2e.reasons.length > 0) {
    lines.push('', ...report.e2e.reasons.map((reason) => `- E2E: ${reason}`))
  }

  if (verify) {
    lines.push(
      '',
      '### 선택 정확도 (shadow 모드: 전체 실행 결과와 비교)',
      '',
      `- Unit 파일 ${verify.unitFiles.selected}/${verify.unitFiles.total}, ` +
        `E2E 파일 ${verify.e2eFiles.selected}/${verify.e2eFiles.total} 선택`,
      verify.misses.length === 0
        ? '- 누락 0건 ✅ (실패한 테스트는 모두 선택 범위 안에 있었음)'
        : `- ❌ 누락 ${verify.misses.length}건: 선택했다면 놓쳤을 실패 테스트`,
      ...verify.misses.map((m) => `  - ${m.tool}: ${code(m.filePath)} — ${m.test}`),
    )
  }

  return `${lines.join('\n')}\n`
}
