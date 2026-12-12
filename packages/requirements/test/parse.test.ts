import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  hasErrors,
  lintRequirements,
  loadRequirementFiles,
  parseCriteria,
  parseRequirement,
} from '../src/index.ts'

const doc = (front: string, body = '## 수용 기준\n\n- AC1: 첫 번째\n- AC2: 두 번째\n') =>
  `---\n${front}\n---\n\n${body}`

const VALID = doc(
  'id: REQ-001\ntitle: 수량 검증\npriority: high\ncomponents:\n  - app/utils/cart.ts',
)

const messages = (content: string, path = 'requirements/REQ-001.md') =>
  parseRequirement(content, path).issues.map((i) => `${i.severity}: ${i.message}`)

describe('parseRequirement', () => {
  it('parses frontmatter and acceptance criteria', () => {
    const { requirement, issues } = parseRequirement(VALID, 'requirements/REQ-001.md')

    expect(issues).toEqual([])
    expect(requirement).toEqual({
      id: 'REQ-001',
      title: '수량 검증',
      priority: 'high',
      components: ['app/utils/cart.ts'],
      criteria: [
        { id: 'AC1', text: '첫 번째' },
        { id: 'AC2', text: '두 번째' },
      ],
      filePath: 'requirements/REQ-001.md',
    })
  })

  it('accepts CRLF line endings, a BOM, "*" bullets, full-width colons and English headings', () => {
    const content = `\uFEFF---\r\nid: REQ-001\r\ntitle: T\r\npriority: low\r\n---\r\n## Acceptance Criteria\r\n* AC1：one\r\n`
    const { requirement, issues } = parseRequirement(content, 'REQ-001.md')

    expect(issues).toEqual([])
    expect(requirement?.criteria).toEqual([{ id: 'AC1', text: 'one' }])
    expect(requirement?.components).toEqual([])
  })

  it('stops reading criteria at the next section', () => {
    const { criteria } = parseCriteria(
      '## 수용 기준\n- AC1: a\n\n## 참고\n- AC2: not a criterion\n',
    )
    expect(criteria).toEqual([{ id: 'AC1', text: 'a' }])
  })

  it('reports a missing frontmatter', () => {
    expect(messages('# no frontmatter')).toEqual([
      'error: missing YAML frontmatter (--- ... ---) at the top of the file',
    ])
  })

  it('reports invalid YAML', () => {
    expect(messages('---\nid: [unclosed\n---\n')[0]).toMatch(/^error: invalid YAML frontmatter/)
  })

  it('reports each invalid frontmatter field', () => {
    expect(messages(doc('id: REQ-1\ntitle: ""\npriority: urgent'))).toEqual([
      'error: frontmatter.id: id must look like REQ-001',
      'error: frontmatter.title: title is required',
      expect.stringMatching(/^error: frontmatter\.priority: /),
    ])
  })

  it('requires the file name to match the id', () => {
    expect(messages(VALID, 'requirements/REQ-002.md')).toEqual([
      'error: file name must match the id (REQ-001.md)',
    ])
  })

  it('requires an acceptance criteria section with at least one criterion', () => {
    const front = 'id: REQ-001\ntitle: T\npriority: low'
    expect(messages(doc(front, '## 설명\n텍스트\n'))).toEqual([
      'error: missing "## 수용 기준" (or "## Acceptance Criteria") section',
    ])
    expect(messages(doc(front, '## 수용 기준\n\n텍스트만 있음\n'))).toEqual([
      'error: no acceptance criteria (expected lines like "- AC1: ...")',
    ])
  })

  it('reports duplicate criteria and warns once about numbering', () => {
    const front = 'id: REQ-001\ntitle: T\npriority: low'
    expect(messages(doc(front, '## 수용 기준\n- AC1: a\n- AC3: b\n- AC3: c\n'))).toEqual([
      'warning: acceptance criteria should be numbered AC1, AC2, ... (found AC3 at #2)',
      'error: duplicate acceptance criterion AC3',
    ])
  })
})

describe('lintRequirements', () => {
  it('reports duplicate ids across files and keeps the first definition', () => {
    const result = lintRequirements([
      { path: 'b/REQ-001.md', content: VALID },
      { path: 'a/REQ-001.md', content: VALID },
    ])

    expect(result.requirements.map((r) => r.filePath)).toEqual(['a/REQ-001.md'])
    expect(result.issues).toEqual([
      {
        file: 'b/REQ-001.md',
        severity: 'error',
        message: 'duplicate id REQ-001 (already defined in a/REQ-001.md)',
      },
    ])
    expect(hasErrors(result.issues)).toBe(true)
  })

  it('treats warnings as non-blocking', () => {
    expect(hasErrors([{ file: 'x', severity: 'warning', message: 'w' }])).toBe(false)
  })
})

describe('loadRequirementFiles', () => {
  const root = mkdtemp(join(tmpdir(), 'aqf-req-'))
  afterAll(async () => rm(await root, { recursive: true, force: true }))

  it('loads .md files, skipping README, _-prefixed files and sub-directories', async () => {
    const cwd = await root
    await mkdir(join(cwd, 'requirements', 'archive'), { recursive: true })
    await writeFile(join(cwd, 'requirements', 'REQ-001.md'), VALID)
    await writeFile(join(cwd, 'requirements', 'README.md'), '# docs')
    await writeFile(join(cwd, 'requirements', '_template.md'), '---')
    await writeFile(join(cwd, 'requirements', 'notes.txt'), 'x')
    await writeFile(join(cwd, 'requirements', 'archive', 'REQ-009.md'), VALID)

    const files = await loadRequirementFiles('requirements', cwd)
    expect(files).toEqual([{ path: join('requirements', 'REQ-001.md'), content: VALID }])
  })
})
