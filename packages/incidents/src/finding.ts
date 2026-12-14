import type { Finding } from '@aqf/core'
import { nextIncidentId } from './issue.ts'

/*
 * Track B5 (docs/blackbox-qa.md §8): a confirmed black-box finding → the same incident document
 * and Issue Form body a person would write, so it joins the existing incident flow (incident lint,
 * Quality Gate G3, `incident.yml`). Nothing here talks to GitHub.
 */

const SEVERITY_LABEL = {
  sev1: 'sev1 — 서비스 중단',
  sev2: 'sev2 — 주요 기능 오류',
  sev3: 'sev3 — 일부 기능 오류',
  sev4: 'sev4 — 경미',
} as const

const VERDICT_LABEL = {
  confirmed: '확정 결함',
  suspected: '의심 결함',
  'spec-question': '기획 확인 필요',
} as const

const requirementsOf = (finding: Finding) => [
  ...new Set(finding.refs.map((ref) => /REQ-\d{3,}/.exec(ref)?.[0]).filter((r) => r !== undefined)),
]

const numbered = (steps: readonly string[]) =>
  steps.map((step, i) => `${i + 1}. ${step}`).join('\n')

/** One paragraph on where the finding came from (run, oracle, reproduction, evidence). */
function provenance(finding: Finding, runId: string): string {
  const evidence = [
    ...finding.evidence.screenshots,
    ...(finding.evidence.trace ? [finding.evidence.trace] : []),
  ]
  return [
    `블랙박스 탐색(\`qa explore\`) 실행 \`${runId}\`의 ${finding.id}에서 생성했습니다.`,
    `판정: ${VERDICT_LABEL[finding.verdict]} · 오라클: ${finding.oracle} · LLM 없는 재실행 ${finding.reproduction.reproduced}/${finding.reproduction.attempts}회 재현 · 화면: ${finding.url}`,
    ...(evidence.length > 0 ? [`증거: ${evidence.map((e) => `\`${e}\``).join(', ')}`] : []),
  ].join('\n')
}

export interface FindingSource {
  runId: string
  /** The day the finding was observed (run start), YYYY-MM-DD. */
  observedOn: string
}

/**
 * Issue Form body (`.github/ISSUE_TEMPLATE/incident.yml` labels), so a finding can be filed as an
 * `incident` issue and go through `incident.yml` like any other incident.
 */
export function issueBodyFromFinding(
  finding: Finding,
  source: FindingSource,
  components: readonly string[] = [],
): string {
  return [
    '### 심각도',
    '',
    SEVERITY_LABEL[finding.severity],
    '',
    '### 발생 시각',
    '',
    source.observedOn,
    '',
    '### 관련 요구사항',
    '',
    requirementsOf(finding).join(', ') || '_No response_',
    '',
    '### 관련 파일',
    '',
    components.join('\n') || '_No response_',
    '',
    '### 증상',
    '',
    finding.actual,
    '',
    provenance(finding, source.runId),
    '',
    '### 재현 절차',
    '',
    numbered(finding.steps),
    '',
    '### 기대 동작',
    '',
    `- ${finding.expected} (출처: ${finding.source})`,
    '',
  ].join('\n')
}

/** Issue body for a `spec-question` finding: the requirement does not decide this case. */
export function specQuestionBody(finding: Finding, source: FindingSource): string {
  return [
    `블랙박스 탐색이 요구사항이 정하지 않은 동작을 발견했습니다. 기획 확인 후 수용 기준(${finding.refs.join(', ') || '관련 REQ'})을 보완해 주세요.`,
    '',
    '### 관찰한 동작',
    '',
    finding.actual,
    '',
    '### 확인이 필요한 내용',
    '',
    finding.expected,
    '',
    '### 재현 절차',
    '',
    numbered(finding.steps),
    '',
    '### 출처',
    '',
    provenance(finding, source.runId),
    '',
  ].join('\n')
}

const yamlString = (text: string) => JSON.stringify(text)

/** `[REQ-008:AC2] 장바구니 수량 (100): "…" 없음` → a short incident title. */
const titleOf = (finding: Finding) => finding.title.replace(/\s+/g, ' ').trim().slice(0, 120)

/**
 * The incident document for a confirmed finding: status `open`, symptom = what the page did,
 * steps = the minimized reproduction, expected behaviour = the oracle's expectation and its source
 * (a requirement's acceptance criterion). Cause and prevention are left for the person analysing.
 */
export function incidentFromFinding(
  finding: Finding,
  source: FindingSource,
  options: { existingIds: readonly string[]; components?: readonly string[] },
): { id: string; markdown: string } {
  const id = nextIncidentId(options.existingIds, Number(source.observedOn.slice(0, 4)))
  const list = (name: string, values: readonly string[]) =>
    values.length === 0 ? `${name}: []` : `${name}:\n${values.map((v) => `  - ${v}`).join('\n')}`
  const markdown = [
    '---',
    `id: ${id}`,
    `title: ${yamlString(titleOf(finding))}`,
    `severity: ${finding.severity}`,
    'status: open',
    `occurredAt: ${source.observedOn}`,
    list('requirements', requirementsOf(finding)),
    list('components', options.components ?? []),
    '---',
    '',
    '> 블랙박스 결함에서 `qa explore promote`로 만든 초안입니다. 근본 원인과 재발 방지는 분석하면서 채워 주세요.',
    '',
    '## 증상',
    '',
    finding.actual,
    '',
    provenance(finding, source.runId),
    '',
    '## 재현 절차',
    '',
    numbered(finding.steps),
    '',
    '## 기대 동작',
    '',
    `- ${finding.expected} (출처: ${finding.source})`,
    '',
    '## 근본 원인',
    '',
    '(분석 후 작성)',
    '',
    '## 재발 방지',
    '',
    '(분석 후 작성)',
    '',
  ].join('\n')
  return { id, markdown }
}
