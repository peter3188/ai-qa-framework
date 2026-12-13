import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lintIncidents, loadIncidentFiles } from '../src/lint.ts'
import { incidentDoc } from './fixtures.ts'

const file = (id: string, front: Record<string, string> = {}) => ({
  path: `incidents/${id}.md`,
  content: incidentDoc({ id, ...front }),
})
const REQS = new Set(['REQ-001'])
const TEST = {
  path: 'apps/web/test/cart.test.ts',
  content: "it('@INC-2026-001 rejects decimals', () => {})",
}

describe('lintIncidents', () => {
  it('maps incidents to the tests that reference them', () => {
    const result = lintIncidents({
      files: [file('INC-2026-001')],
      requirementIds: REQS,
      tests: [TEST],
    })

    expect(result.issues).toEqual([])
    expect(result.incidents.map((i) => i.id)).toEqual(['INC-2026-001'])
    expect(result.regressionTests.get('INC-2026-001')).toEqual(['apps/web/test/cart.test.ts'])
  })

  it('fails a resolved incident without a regression test', () => {
    const { issues } = lintIncidents({
      files: [file('INC-2026-002')],
      requirementIds: REQS,
      tests: [TEST],
    })
    expect(issues).toEqual([
      {
        file: 'incidents/INC-2026-002.md',
        severity: 'error',
        message:
          'resolved incident INC-2026-002 has no regression test (tag a test with @INC-2026-002)',
      },
    ])
  })

  it('only warns while the incident is still open', () => {
    const { issues } = lintIncidents({
      files: [file('INC-2026-002', { status: 'open' })],
      requirementIds: REQS,
      tests: [TEST],
    })
    expect(issues.map((i) => i.severity)).toEqual(['warning'])
  })

  it('does not count a longer id as a reference (INC-2026-0010 ≠ INC-2026-001)', () => {
    const { issues } = lintIncidents({
      files: [file('INC-2026-001')],
      requirementIds: REQS,
      tests: [{ path: 'a.test.ts', content: "it('@INC-2026-0010', () => {})" }],
    })
    expect(issues.map((i) => i.severity)).toEqual(['error'])
  })

  it('counts the identifier form used by Kotlin, Swift and C# tests', () => {
    const { issues, regressionTests } = lintIncidents({
      files: [file('INC-2026-001')],
      requirementIds: REQS,
      tests: [
        {
          path: 'apps/android/src/test/CartTest.kt',
          content: 'fun test_INC_2026_001_keepsInteger() {}',
        },
      ],
    })
    expect(issues).toEqual([])
    expect(regressionTests.get('INC-2026-001')).toEqual(['apps/android/src/test/CartTest.kt'])
  })

  it('reports duplicate ids and unknown requirements', () => {
    const { issues } = lintIncidents({
      files: [
        file('INC-2026-001', { requirements: '[REQ-404]' }),
        { path: 'incidents/z/INC-2026-001.md', content: incidentDoc() },
      ],
      requirementIds: REQS,
      tests: [TEST],
    })
    expect(issues.map((i) => i.message)).toEqual([
      'unknown requirement REQ-404',
      'duplicate id INC-2026-001 (already defined in incidents/INC-2026-001.md)',
    ])
  })

  it('passes document problems through', () => {
    const { incidents, issues } = lintIncidents({
      files: [{ path: 'incidents/INC-2026-001.md', content: 'no frontmatter' }],
      requirementIds: REQS,
      tests: [],
    })
    expect(incidents).toEqual([])
    expect(issues).toHaveLength(1)
  })
})

describe('loadIncidentFiles', () => {
  it('loads incident markdown files but not README or _templates', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aqf-incidents-'))
    try {
      await mkdir(join(root, 'incidents'))
      for (const name of [
        'INC-2026-002.md',
        'INC-2026-001.md',
        'README.md',
        '_template.md',
        'notes.txt',
      ]) {
        await writeFile(join(root, 'incidents', name), name)
      }
      const files = await loadIncidentFiles('incidents', root)
      expect(files).toEqual([
        { path: 'incidents/INC-2026-001.md', content: 'INC-2026-001.md' },
        { path: 'incidents/INC-2026-002.md', content: 'INC-2026-002.md' },
      ])
      expect(await loadIncidentFiles('missing', root)).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
