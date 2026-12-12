import { describe, expect, it } from 'vitest'
import { listItems, parseIncident, readSections, section, SECTIONS } from '../src/document.ts'
import { incidentDoc } from './fixtures.ts'

const FILE = 'incidents/INC-2026-001.md'
const BOM = String.fromCharCode(0xfeff)

describe('parseIncident', () => {
  it('parses a complete resolved incident', () => {
    const { incident, issues } = parseIncident(incidentDoc(), FILE)

    expect(issues).toEqual([])
    expect(incident).toMatchObject({
      id: 'INC-2026-001',
      severity: 'sev2',
      status: 'resolved',
      requirements: ['REQ-001'],
      components: ['apps/web/app/composables/useCart.ts'],
      expected: ['Decimal quantities are rejected', 'The previous quantity is kept'],
      filePath: FILE,
    })
  })

  it('accepts English section names and a UTF-8 BOM', () => {
    const doc = `${BOM}${incidentDoc({}, { 증상: '', Symptom: 'Broken total' })}`
    expect(parseIncident(doc, FILE).issues).toEqual([])
  })

  it('reports a missing frontmatter block', () => {
    expect(parseIncident('# no frontmatter', FILE).issues.map((i) => i.message)).toEqual([
      'missing YAML frontmatter (--- ... ---) at the top of the file',
    ])
  })

  it('reports invalid YAML', () => {
    const { incident, issues } = parseIncident('---\nid: [unclosed\n---\n', FILE)
    expect(incident).toBeUndefined()
    expect(issues[0]?.message).toMatch(/^invalid YAML frontmatter/)
  })

  it.each([
    [{ id: 'INC-26-1' }, 'frontmatter.id'],
    [{ severity: 'sev5' }, 'frontmatter.severity'],
    [{ status: 'closed' }, 'frontmatter.status'],
    [{ requirements: '[REQ-1]' }, 'frontmatter.requirements.0'],
    [{ occurredAt: 'yesterday' }, 'frontmatter.occurredAt'],
  ])('rejects invalid frontmatter %o', (front, path) => {
    const { incident, issues } = parseIncident(incidentDoc(front), FILE)
    expect(incident).toBeUndefined()
    expect(issues.some((i) => i.message.startsWith(path))).toBe(true)
  })

  it('requires the file name to match the id', () => {
    const { issues } = parseIncident(incidentDoc(), 'incidents/INC-2026-009.md')
    expect(issues.map((i) => i.message)).toEqual(['file name must match the id (INC-2026-001.md)'])
  })

  it('requires symptom, steps and expected behaviour for every status', () => {
    const doc = incidentDoc(
      { status: 'open' },
      { 증상: '', '재현 절차': '', '근본 원인': '', '재발 방지': '' },
    )
    expect(parseIncident(doc, FILE).issues.map((i) => i.message)).toEqual([
      'missing "## 증상" section',
      'missing "## 재현 절차" section',
    ])
  })

  it('requires root cause and prevention once resolved, and treats placeholders as empty', () => {
    const doc = incidentDoc({}, { '근본 원인': '(분석 후 작성)', '재발 방지': '' })
    expect(parseIncident(doc, FILE).issues.map((i) => i.message)).toEqual([
      '"## 근본 원인" is empty (required once resolved)',
      'missing "## 재발 방지" section',
    ])
  })

  it('does not require root cause while the incident is open', () => {
    const doc = incidentDoc(
      { status: 'mitigated' },
      { '근본 원인': '(분석 후 작성)', '재발 방지': '' },
    )
    expect(parseIncident(doc, FILE).issues).toEqual([])
  })

  it('needs at least one real expected-behaviour item', () => {
    for (const text of ['Totals stay integers.', '- (분석 후 작성)']) {
      const { incident, issues } = parseIncident(incidentDoc({}, { '기대 동작': text }), FILE)
      expect(incident?.expected).toEqual([])
      expect(issues.map((i) => i.message)).toEqual([
        '"## 기대 동작" needs at least one list item (- ...)',
      ])
    }
  })
})

describe('sections', () => {
  it('splits ## headings and trims their text', () => {
    expect(readSections('intro\n## A\n\n text \n\n## B\nx\n')).toEqual({ A: 'text', B: 'x' })
  })

  it('finds a section by any alias, case-insensitively', () => {
    expect(section({ 'expected behavior': 'x' }, SECTIONS.expected)).toBe('x')
    expect(section({}, SECTIONS.expected)).toBeUndefined()
  })

  it('reads bullet and numbered items', () => {
    expect(listItems('- a\n* b\n1. c\n2) d\nplain')).toEqual(['a', 'b', 'c', 'd'])
    expect(listItems(undefined)).toEqual([])
  })
})
