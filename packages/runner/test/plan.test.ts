import { impactReportSchema, type ImpactReport } from '@aqf/core'
import { describe, expect, it } from 'vitest'
import { filterSteps, planRun, stepWorkspaces, type Step } from '../src/index.ts'

const report: ImpactReport = impactReportSchema.parse({
  generatedAt: '2026-12-12T00:00:00.000Z',
  base: 'origin/main',
  head: 'HEAD',
  changedFiles: [],
  fullRunReasons: [],
  unit: {
    mode: 'selected',
    projects: [
      { dir: 'apps/web', mode: 'selected', tests: ['test/a.test.ts', 'test/b.test.ts'] },
      { dir: 'packages/lib', mode: 'none', tests: [] },
      { dir: 'packages/core', mode: 'all', tests: ['test/x.test.ts'] },
    ],
  },
  e2e: {
    mode: 'selected',
    projects: [
      { dir: 'apps/web', mode: 'selected', specs: ['e2e/home.spec.ts'] },
      { dir: 'apps/admin', mode: 'none', specs: [] },
    ],
    reasons: [],
  },
  requirements: [],
  affectedFiles: [],
})

describe('planRun', () => {
  it('runs every unit test once from the root in shadow mode', () => {
    expect(planRun(report, 'unit', 'shadow')).toEqual([
      { command: 'npm', args: ['run', 'test:unit'], cwd: '.', label: 'unit: all workspaces' },
    ])
  })

  it('runs only selected unit test files per workspace in enforce mode', () => {
    expect(planRun(report, 'unit', 'enforce')).toEqual([
      {
        command: 'npx',
        args: ['vitest', 'run', '--coverage', 'test/a.test.ts', 'test/b.test.ts'],
        cwd: 'apps/web',
        label: 'unit: apps/web (2 file(s))',
      },
      {
        command: 'npm',
        args: ['run', 'test:unit'],
        cwd: 'packages/core',
        label: 'unit: packages/core (all)',
      },
    ])
  })

  it('runs every E2E project in shadow mode, including ones with nothing selected', () => {
    expect(planRun(report, 'e2e', 'shadow').map((s) => [s.cwd, s.args.join(' ')])).toEqual([
      ['apps/web', 'run test:e2e'],
      ['apps/admin', 'run test:e2e'],
    ])
  })

  it('runs only selected specs in enforce mode', () => {
    expect(planRun(report, 'e2e', 'enforce')).toEqual([
      {
        command: 'npx',
        args: ['playwright', 'test', 'e2e/home.spec.ts'],
        cwd: 'apps/web',
        label: 'e2e: apps/web (1 spec(s))',
      },
    ])
  })
})

describe('filterSteps / stepWorkspaces (CI matrix shards)', () => {
  const known = { npm: ['apps/web', 'packages/lib', 'packages/core'], all: [] as string[] }
  known.all = [...known.npm, 'apps/android']
  const mutation: Step[] = [
    {
      command: 'npx',
      args: ['stryker', 'run'],
      cwd: 'packages/lib',
      label: 'mutation: packages/lib (all)',
    },
    {
      command: 'npx',
      args: ['stryker', 'run'],
      cwd: 'packages/core',
      label: 'mutation: packages/core (all)',
    },
    {
      command: 'sh',
      args: ['-c', 'gradle pitest'],
      cwd: 'apps/android',
      label: 'mutation: apps/android (android)',
    },
  ]

  it('keeps only the steps of the selected workspaces, in plan order', () => {
    expect(
      filterSteps(mutation, ['apps/android', 'packages/lib'], known).map((s) => s.cwd),
    ).toEqual(['packages/lib', 'apps/android'])
  })

  it('a selected workspace with nothing planned gives no step (not an error)', () => {
    expect(filterSteps(mutation, ['apps/web'], known)).toEqual([])
  })

  it('splits the root shadow step into the selected npm workspaces', () => {
    const shadow = planRun(report, 'unit', 'shadow')
    expect(filterSteps(shadow, ['packages/core', 'apps/android'], known)).toEqual([
      {
        command: 'npm',
        args: ['run', 'test:unit'],
        cwd: 'packages/core',
        label: 'unit: packages/core (all)',
      },
    ])
  })

  it('rejects a workspace it does not know', () => {
    expect(() => filterSteps(mutation, ['packages/nope'], known)).toThrow(
      'unknown workspace packages/nope',
    )
  })

  it('lists the workspaces a plan runs in (root step expanded), for a matrix', () => {
    expect(stepWorkspaces(mutation, known.npm)).toEqual([
      'packages/lib',
      'packages/core',
      'apps/android',
    ])
    expect(stepWorkspaces(planRun(report, 'unit', 'shadow'), known.npm)).toEqual(known.npm)
    expect(stepWorkspaces([...mutation, mutation[0] as Step], known.npm)).toHaveLength(3)
  })
})
