import type { ExplorationRun } from '@aqf/core'

const STOP: Record<ExplorationRun['stopReason'], string> = {
  'goal-reached': '목표 달성',
  'max-steps': '최대 단계 수 도달',
  'max-wall-time': '시간 예산 소진',
  'no-progress': '진행 없음 (새 상태·새 판정 없음)',
  'no-candidates': '더 할 행동 없음',
  'safety-stop': '안전 장치로 중단',
  'environment-error': '대상 서비스 오류로 중단',
  'stopped-by-user': '중단됨',
}

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ')

/** `report.md`: the run for people, readable on a phone (docs/blackbox-qa.md §7). */
export function renderRunMarkdown(run: ExplorationRun): string {
  const v = run.verdicts
  const lines = [
    `## 블랙박스 탐색 ${run.id}`,
    '',
    `- 환경: \`${run.environment}\` (${run.baseUrl}) · 정책: ${run.policy}`,
    `- 종료: ${STOP[run.stopReason]} · ${run.usage.steps}단계 · ${Math.round(run.usage.wallMs / 1000)}초`,
    `- 탐색: 상태 ${run.coverage.states}개 · 전이 ${run.coverage.transitions}개`,
    `- 판정: 확정 ${v.confirmed} · 의심 ${v.suspected} · 기획 확인 ${v['spec-question']} · 정상 ${v.pass} · 미검증 ${v['not-verified']}`,
    '',
  ]
  if (run.findings.length > 0) {
    lines.push('### 결함 후보', '', '| ID | 판정 | 내용 | 위치 |', '|---|---|---|---|')
    for (const f of run.findings) {
      lines.push(`| ${f.id} | ${f.verdict} | ${cell(f.title)} | ${cell(f.url)} |`)
    }
    lines.push('')
    for (const f of run.findings) {
      lines.push(
        `<details><summary>${f.id} 재현 절차</summary>`,
        '',
        ...f.steps.map((s, i) => `${i + 1}. ${s}`),
        '',
        `- 기대: ${f.expected} (출처: ${f.source})`,
        `- 실제: ${f.actual}`,
        '',
        '</details>',
        '',
      )
    }
  } else {
    lines.push('결함 후보 없음', '')
  }
  if (run.notVerified.length > 0) {
    lines.push('### 미검증', '', ...run.notVerified.map((n) => `- ${n.reason}: ${n.detail}`), '')
  }
  return `${lines.join('\n')}\n`
}
