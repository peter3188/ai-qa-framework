import { describe, expect, it } from 'vitest'
import { parseIncident } from '../src/document.ts'
import { incidentFromIssue, nextIncidentId, readIssueForm } from '../src/issue.ts'

const NOW = new Date('2026-12-12T09:00:00Z')

const form = (fields: Record<string, string>) =>
  Object.entries(fields)
    .map(([k, v]) => `### ${k}\n\n${v}\n`)
    .join('\n')

const ISSUE = {
  number: 42,
  title: '[장애] 수량에 소수가 입력됨',
  url: 'https://github.com/acme/shop/issues/42',
  body: form({
    심각도: 'sev2 — 주요 기능 오류',
    '발생 시각': '2026-03-02 14:10 KST',
    '관련 요구사항': 'REQ-001, REQ-001 and REQ-003',
    '관련 파일': '- `apps/web/app/composables/useCart.ts`\napps/web/app/pages/cart.vue',
    증상: '합계에 2.5개가 표시됨',
    '재현 절차': '1. 상품 담기\n2. 수량에 2.5 입력',
    '기대 동작': '소수 수량은 거부된다\n- 이전 수량이 유지된다',
  }),
}

describe('readIssueForm', () => {
  it('reads ### blocks and empties _No response_', () => {
    expect(readIssueForm('### 증상\n\nbroken\n\n### 관련 파일\n\n_No response_\n')).toEqual({
      증상: 'broken',
      '관련 파일': '',
    })
  })
})

describe('nextIncidentId', () => {
  it('numbers incidents per year', () => {
    expect(nextIncidentId([], 2026)).toBe('INC-2026-001')
    expect(nextIncidentId(['INC-2026-001', 'INC-2026-007', 'INC-2025-099'], 2026)).toBe(
      'INC-2026-008',
    )
    expect(nextIncidentId(['INC-2025-099'], 2027)).toBe('INC-2027-001')
  })
})

describe('incidentFromIssue', () => {
  it('drafts a valid open incident from the issue form', () => {
    const { id, markdown } = incidentFromIssue(ISSUE, { existingIds: ['INC-2026-001'], now: NOW })

    expect(id).toBe('INC-2026-002')
    const { incident, issues } = parseIncident(markdown, `incidents/${id}.md`)
    expect(issues).toEqual([])
    expect(incident).toMatchObject({
      id: 'INC-2026-002',
      title: '수량에 소수가 입력됨',
      severity: 'sev2',
      status: 'open',
      occurredAt: '2026-03-02',
      requirements: ['REQ-001', 'REQ-003'],
      components: ['apps/web/app/composables/useCart.ts', 'apps/web/app/pages/cart.vue'],
      issue: ISSUE.url,
      expected: ['소수 수량은 거부된다', '이전 수량이 유지된다'],
    })
  })

  it('falls back to sev3, today and the issue number for missing fields', () => {
    const { id, markdown } = incidentFromIssue(
      {
        ...ISSUE,
        title: '[장애]',
        body: form({ 증상: 'x', '재현 절차': 'y', '기대 동작': 'z', 심각도: '_No response_' }),
      },
      { existingIds: [], now: NOW },
    )
    const { incident } = parseIncident(markdown, `incidents/${id}.md`)
    expect(incident).toMatchObject({
      id: 'INC-2026-001',
      title: 'Issue #42',
      severity: 'sev3',
      occurredAt: '2026-12-12',
      requirements: [],
      components: [],
    })
  })

  it('keeps quotes and colons in the title valid YAML', () => {
    const { id, markdown } = incidentFromIssue(
      { ...ISSUE, title: 'Checkout: "pay" button # broken' },
      { existingIds: [], now: NOW },
    )
    expect(parseIncident(markdown, `incidents/${id}.md`).incident?.title).toBe(
      'Checkout: "pay" button # broken',
    )
  })
})
