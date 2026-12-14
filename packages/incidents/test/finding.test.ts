import type { Finding } from '@aqf/core'
import { describe, expect, it } from 'vitest'
import { parseIncident } from '../src/document.ts'
import { incidentFromFinding, issueBodyFromFinding, specQuestionBody } from '../src/finding.ts'
import { incidentFromIssue, readIssueForm } from '../src/issue.ts'

const FINDING: Finding = {
  id: 'F-run1-3',
  verdict: 'confirmed',
  title: '[REQ-008:AC2] 장바구니 수량 (100): "수량은 99 이하여야 합니다" 없음 (AQF 샘플 상점)',
  severity: 'sev2',
  refs: ['REQ-008:AC2'],
  oracle: 'specification',
  expected: '"수량은 99 이하여야 합니다" 표시',
  source: 'REQ-008:AC2',
  actual: '"수량은 99 이하여야 합니다" 없음 (AQF 샘플 상점)',
  steps: ['/cart 로 이동', 'textbox "사과 수량" 에 "100" 입력', 'button "변경" 클릭'],
  actions: [],
  reproduction: { attempts: 3, reproduced: 3 },
  evidence: { screenshots: ['artifacts/run1-row.png'], events: [] },
  url: 'http://localhost:3200/cart',
}
const SOURCE = { runId: 'run1', observedOn: '2026-12-14' }

describe('incidentFromFinding', () => {
  it('writes a valid open incident with the finding as symptom, steps and expectation', () => {
    const { id, markdown } = incidentFromFinding(FINDING, SOURCE, {
      existingIds: ['INC-2026-001'],
      components: ['apps/sample-shop/app/pages/cart.vue'],
    })
    expect(id).toBe('INC-2026-002')
    const { incident, issues } = parseIncident(markdown, `incidents/${id}.md`)
    expect(issues).toEqual([])
    expect(incident).toMatchObject({
      id,
      status: 'open',
      severity: 'sev2',
      occurredAt: '2026-12-14',
      requirements: ['REQ-008'],
      components: ['apps/sample-shop/app/pages/cart.vue'],
      expected: ['"수량은 99 이하여야 합니다" 표시 (출처: REQ-008:AC2)'],
    })
    expect(markdown).toContain('1. /cart 로 이동\n2. textbox "사과 수량" 에 "100" 입력')
    expect(markdown).toContain('LLM 없는 재실행 3/3회 재현')
    expect(markdown).toContain('`artifacts/run1-row.png`')
  })
})

describe('issueBodyFromFinding', () => {
  it('fills the incident Issue Form, so incident.yml turns it into the same document', () => {
    const body = issueBodyFromFinding(FINDING, SOURCE)
    expect(readIssueForm(body)).toMatchObject({
      심각도: 'sev2 — 주요 기능 오류',
      '발생 시각': '2026-12-14',
      '관련 요구사항': 'REQ-008',
      '관련 파일': '',
    })
    const { markdown } = incidentFromIssue(
      { number: 7, title: `[장애] ${FINDING.title}`, body, url: 'https://github.com/o/r/issues/7' },
      { existingIds: [], now: new Date('2026-12-15T00:00:00Z') },
    )
    const { incident, issues } = parseIncident(markdown, 'incidents/INC-2026-001.md')
    expect(issues).toEqual([])
    expect(incident?.requirements).toEqual(['REQ-008'])
    expect(incident?.occurredAt).toBe('2026-12-14')
    expect(incident?.expected).toEqual(['"수량은 99 이하여야 합니다" 표시 (출처: REQ-008:AC2)'])
  })
})

describe('specQuestionBody', () => {
  it('asks the planner about the undecided case with the steps that reach it', () => {
    const body = specQuestionBody(
      {
        ...FINDING,
        verdict: 'spec-question',
        refs: ['REQ-009:AC1'],
        expected: '요구사항이 정하지 않은 경우: 공백 받는 사람 — 기획 확인 필요 여부',
        actual: '받아들여짐 (http://localhost:3200/checkout)',
      },
      SOURCE,
    )
    expect(body).toContain('수용 기준(REQ-009:AC1)을 보완')
    expect(body).toContain('### 관찰한 동작\n\n받아들여짐')
    expect(body).toContain('판정: 기획 확인 필요')
    expect(body).toContain('1. /cart 로 이동')
  })
})
