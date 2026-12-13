import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { defineQaConfig, type ChangedFile, type ImpactReport } from '@aqf/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { computeImpact } from '../src/index.ts'
import { FIXTURE, REQUIREMENTS, createRepo, fakeGit, modified, removeRepo } from './helpers.ts'

const config = defineQaConfig().impact
const NOW = new Date('2026-12-12T00:00:00.000Z')

let repo: string
beforeAll(async () => {
  repo = await createRepo(FIXTURE)
})
afterAll(() => removeRepo(repo))

const impact = (changed: ChangedFile[], root = repo) =>
  computeImpact({
    repoRoot: root,
    base: 'origin/main',
    head: 'HEAD',
    git: fakeGit(changed),
    config,
    requirements: REQUIREMENTS,
    now: NOW,
  })

/** Compact view: selected files per workspace (or the mode when nothing is listed). */
function selection(report: ImpactReport) {
  const pick = (projects: { dir: string; mode: string; files: string[] }[]) =>
    Object.fromEntries(projects.map((p) => [p.dir, p.mode === 'selected' ? p.files : p.mode]))
  return {
    unit: pick(report.unit.projects.map((p) => ({ ...p, files: p.tests }))),
    e2e: pick(report.e2e.projects.map((p) => ({ ...p, files: p.specs }))),
    requirements: report.requirements.map((r) => r.id),
    fullRun: report.fullRunReasons.length > 0,
  }
}

describe('computeImpact — dependency graph scenarios', () => {
  it('1. util used via explicit import and Nuxt auto-import → all dependent tests + REQ E2E', async () => {
    const report = await impact(modified('apps/web/app/utils/price.ts'))

    expect(selection(report)).toEqual({
      unit: {
        'packages/lib': 'none',
        'apps/web': [
          'test/nuxt/PriceTag.test.ts',
          'test/nuxt/useTotal.test.ts',
          'test/unit/price.test.ts',
        ],
      },
      e2e: { 'apps/web': ['e2e/home.spec.ts'] },
      requirements: ['REQ-001'],
      fullRun: false,
    })
    expect(report.unit.mode).toBe('selected')
    expect(report.requirements[0]?.files).toEqual([
      'apps/web/app/components/PriceTag.vue',
      'apps/web/app/composables/useTotal.ts',
      'apps/web/app/pages/index.vue',
      'apps/web/app/utils/price.ts',
    ])
  })

  it('2. component used in a template → its test and the page E2E', async () => {
    const report = await impact(modified('apps/web/app/components/PriceTag.vue'))

    expect(selection(report).unit['apps/web']).toEqual(['test/nuxt/PriceTag.test.ts'])
    expect(selection(report).e2e).toEqual({ 'apps/web': ['e2e/home.spec.ts'] })
    expect(report.affectedFiles).toContain('apps/web/app/pages/index.vue')
  })

  it('3. page without unit tests → only the E2E of its requirement', async () => {
    const report = await impact(modified('apps/web/app/pages/about.vue'))

    expect(selection(report)).toEqual({
      unit: { 'packages/lib': 'none', 'apps/web': 'none' },
      e2e: { 'apps/web': ['e2e/about.spec.ts'] },
      requirements: ['REQ-002'],
      fullRun: false,
    })
    expect(report.unit.mode).toBe('none')
  })

  it('4. changed E2E spec → that spec only', async () => {
    const report = await impact(modified('apps/web/e2e/home.spec.ts'))

    expect(selection(report).e2e).toEqual({ 'apps/web': ['e2e/home.spec.ts'] })
    expect(report.unit.mode).toBe('none')
  })

  it('5. changed unit test → that test only, no E2E', async () => {
    const report = await impact(modified('apps/web/test/unit/price.test.ts'))

    expect(selection(report).unit['apps/web']).toEqual(['test/unit/price.test.ts'])
    expect(report.e2e.mode).toBe('none')
  })

  it('6. workspace package → its tests and the app code that imports it by name', async () => {
    const report = await impact(modified('packages/lib/src/math.ts'))

    expect(selection(report)).toEqual({
      unit: {
        'packages/lib': ['test/math.test.ts'],
        'apps/web': ['test/nuxt/useTotal.test.ts'],
      },
      e2e: { 'apps/web': ['e2e/home.spec.ts'] },
      requirements: ['REQ-001'],
      fullRun: false,
    })
  })

  it('7. source not linked to any requirement → every E2E spec (fail-safe)', async () => {
    const report = await impact(modified('apps/web/app/utils/unmapped.ts'))

    expect(report.e2e.projects[0]?.mode).toBe('all')
    expect(report.e2e.reasons[0]).toContain('apps/web/app/utils/unmapped.ts')
    expect(report.unit.mode).toBe('none')
  })

  it('8. test fixture (non-source file) → every test of that workspace only', async () => {
    const report = await impact(modified('apps/web/test/fixtures/data.json'))

    expect(selection(report).unit['packages/lib']).toBe('none')
    expect(report.unit.projects.find((p) => p.dir === 'apps/web')).toMatchObject({
      mode: 'all',
      tests: [
        'test/nuxt/PriceTag.test.ts',
        'test/nuxt/useTotal.test.ts',
        'test/unit/price.test.ts',
      ],
    })
    expect(report.e2e.projects[0]?.mode).toBe('all')
    expect(report.fullRunReasons).toEqual([])
  })

  it('9. documentation only → nothing to run', async () => {
    const report = await impact(modified('docs/guide.md', 'README.md', 'requirements/REQ-001.md'))

    expect(report.unit.mode).toBe('none')
    expect(report.e2e.mode).toBe('none')
    expect(report.affectedFiles).toEqual([])
  })
})

describe('computeImpact — fail-safe full runs', () => {
  it.each([
    ['10. Nuxt config', 'apps/web/nuxt.config.ts'],
    ['11. lockfile', 'package-lock.json'],
    ['12. layout', 'apps/web/app/layouts/default.vue'],
    ['13. app.vue', 'apps/web/app/app.vue'],
    ['14. workflow', '.github/workflows/ci.yml'],
  ])('%s → full run', async (_name, path) => {
    const report = await impact(modified(path))

    expect(report.fullRunReasons).toEqual([
      { file: path, reason: 'build or dependency configuration changed' },
    ])
    expect(report.unit.mode).toBe('all')
    expect(report.e2e.mode).toBe('all')
    expect(report.unit.projects.every((p) => p.mode === 'all')).toBe(true)
  })

  it('15. deleted source file → full run', async () => {
    const report = await impact([{ path: 'apps/web/app/utils/old.ts', status: 'deleted' }])
    expect(report.fullRunReasons[0]?.reason).toContain('source file deleted')
  })

  it('16. renamed source file → full run, reported with its old path', async () => {
    const report = await impact([
      {
        path: 'apps/web/app/utils/new.ts',
        status: 'renamed',
        oldPath: 'apps/web/app/utils/old.ts',
      },
    ])
    expect(report.fullRunReasons).toEqual([
      {
        file: 'apps/web/app/utils/old.ts',
        reason: 'source file renamed (its dependents cannot be traced)',
      },
    ])
  })

  it('17. file outside every workspace → full run', async () => {
    const report = await impact(modified('scripts/release.ts'))
    expect(report.fullRunReasons[0]?.reason).toBe('file outside every workspace')
  })

  it('17b. file inside a declared (non-npm) project → no full run, nothing selected', async () => {
    const changed = [
      ...modified('apps/android/core/src/main/kotlin/Quantity.kt'),
      {
        path: 'apps/android/app/New.kt',
        oldPath: 'apps/android/app/Old.kt',
        status: 'renamed' as const,
      },
    ]
    const report = await computeImpact({
      repoRoot: repo,
      base: 'origin/main',
      head: 'HEAD',
      git: fakeGit(changed),
      config,
      requirements: REQUIREMENTS,
      declaredDirs: ['apps/android'],
      now: NOW,
    })
    expect(selection(report)).toEqual({
      unit: { 'packages/lib': 'none', 'apps/web': 'none' },
      e2e: { 'apps/web': 'none' },
      requirements: [],
      fullRun: false,
    })
    expect(report.changedFiles.map((f) => f.path)).toContain('apps/android/app/New.kt')
  })

  it('17c. a file moved out of a declared project is still a fail-safe full run', async () => {
    const report = await computeImpact({
      repoRoot: repo,
      base: 'origin/main',
      head: 'HEAD',
      git: fakeGit([{ path: 'scripts/x.ts', oldPath: 'apps/android/x.ts', status: 'renamed' }]),
      config,
      requirements: REQUIREMENTS,
      declaredDirs: ['apps/android'],
      now: NOW,
    })
    expect(report.fullRunReasons.length).toBeGreaterThan(0)
  })

  it('18. Nuxt types missing (nuxt prepare not run) → full run', async () => {
    const root = await createRepo(FIXTURE)
    await rm(join(root, 'apps/web/.nuxt'), { recursive: true })
    try {
      const report = await impact(modified('apps/web/app/utils/price.ts'), root)
      expect(report.fullRunReasons[0]?.reason).toContain('Nuxt types missing in apps/web')
      expect(report.unit.mode).toBe('all')
    } finally {
      await removeRepo(root)
    }
  })

  it('ignores documentation next to a real change', async () => {
    const report = await impact(modified('docs/a.md', 'apps/web/app/pages/about.vue'))
    expect(report.changedFiles).toHaveLength(2)
    expect(selection(report).e2e).toEqual({ 'apps/web': ['e2e/about.spec.ts'] })
  })
})

describe('computeImpact — incident regression tests', () => {
  it('always selects tests that reference an incident, even for unrelated changes', async () => {
    const root = await createRepo({
      ...FIXTURE,
      'apps/web/test/regression/INC-2026-001.test.ts':
        "import { sum } from '../../app/utils/price'\nit('@INC-2026-001 keeps totals integer', () => sum([]))\n",
      'apps/web/e2e/incident.spec.ts': "test('cart', { tag: ['@INC-2026-001'] }, async () => {})\n",
      'apps/web/test/regression/kotlin-style.test.ts':
        "it('test_INC_2026_002_keepsInteger', () => {})\n",
    })
    try {
      const report = await impact(modified('apps/web/app/pages/about.vue'), root)

      expect(selection(report)).toEqual({
        unit: {
          'packages/lib': 'none',
          'apps/web': [
            'test/regression/INC-2026-001.test.ts',
            'test/regression/kotlin-style.test.ts',
          ],
        },
        e2e: { 'apps/web': ['e2e/about.spec.ts', 'e2e/incident.spec.ts'] },
        requirements: ['REQ-002'],
        fullRun: false,
      })
    } finally {
      await removeRepo(root)
    }
  })
})
