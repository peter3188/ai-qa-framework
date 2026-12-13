import { describe, expect, it } from 'vitest'
import { defineQaConfig, qaConfigSchema } from '../src/index.ts'

describe('defineQaConfig', () => {
  it('fills defaults that match docs/qa-strategy.md §5.1', () => {
    const config = defineQaConfig()

    expect(config).toEqual({
      requirementsDir: 'requirements',
      incidentsDir: 'incidents',
      baseBranch: 'main',
      gate: {
        diffCoverage: 80,
        maxCoverageDropPercentPoints: 1,
        mutationScoreBreak: 60,
        mutationScoreTarget: 75,
      },
      trace: { testFiles: ['apps/**'] },
      flaky: { quarantine: [] },
      autoMerge: expect.objectContaining({ maxChangedLines: 1500 }),
      projects: [],
      blackbox: expect.objectContaining({ environments: [], regressionDir: 'e2e/blackbox' }),
      testgen: expect.objectContaining({ provider: 'ollama', baseUrl: 'http://localhost:11434' }),
      impact: expect.objectContaining({
        unitTests: ['test/**/*.test.ts'],
        e2eTests: ['e2e/**/*.spec.ts'],
      }),
    })
  })

  it('makes dependency and build configuration changes force a full run by default', () => {
    const { fullRun, ignore } = defineQaConfig().impact

    expect(fullRun).toEqual(
      expect.arrayContaining(['package-lock.json', '*/*/nuxt.config.*', '.github/workflows/**']),
    )
    expect(ignore).toEqual(expect.arrayContaining(['**/*.md', 'docs/**']))
  })

  it('lets a project override impact globs', () => {
    const config = defineQaConfig({ impact: { e2eTests: ['tests/e2e/**/*.ts'] } })

    expect(config.impact.e2eTests).toEqual(['tests/e2e/**/*.ts'])
    expect(config.impact.unitTests).toEqual(['test/**/*.test.ts'])
  })

  it('keeps explicit values and fills the rest of the gate block', () => {
    const config = defineQaConfig({ baseBranch: 'develop', gate: { diffCoverage: 90 } })

    expect(config.baseBranch).toBe('develop')
    expect(config.gate.diffCoverage).toBe(90)
    expect(config.gate.mutationScoreBreak).toBe(60)
  })

  it.each([
    [-1, 'below 0'],
    [101, 'above 100'],
  ])('rejects diffCoverage %s (%s)', (value) => {
    expect(() => defineQaConfig({ gate: { diffCoverage: value } })).toThrow()
  })

  it('accepts the 0 and 100 boundaries', () => {
    expect(defineQaConfig({ gate: { diffCoverage: 0 } }).gate.diffCoverage).toBe(0)
    expect(defineQaConfig({ gate: { diffCoverage: 100 } }).gate.diffCoverage).toBe(100)
  })

  it('rejects an empty base branch', () => {
    expect(() => defineQaConfig({ baseBranch: '' })).toThrow()
  })

  it('rejects a break threshold above the target', () => {
    expect(() =>
      defineQaConfig({ gate: { mutationScoreBreak: 80, mutationScoreTarget: 70 } }),
    ).toThrow('mutationScoreBreak must not exceed gate.mutationScoreTarget')
  })

  it('accepts a break threshold equal to the target', () => {
    const config = defineQaConfig({ gate: { mutationScoreBreak: 70, mutationScoreTarget: 70 } })
    expect(config.gate.mutationScoreBreak).toBe(70)
  })
})

describe('flaky.quarantine', () => {
  const entry = {
    name: 'cart total',
    issue: 'https://github.com/o/r/issues/1',
    until: '2026-12-31',
  }

  it('defaults to no quarantine and accepts a complete entry', () => {
    expect(defineQaConfig().flaky.quarantine).toEqual([])
    expect(
      defineQaConfig({ flaky: { quarantine: [{ ...entry, file: 'apps/**' }] } }).flaky.quarantine,
    ).toEqual([{ ...entry, file: 'apps/**' }])
  })

  it.each([
    [{ ...entry, issue: undefined }, 'issue'],
    [{ ...entry, issue: 'see slack' }, 'issue'],
    [{ ...entry, until: undefined }, 'until'],
    [{ ...entry, until: '31.12.2026' }, 'until'],
    [{ ...entry, name: '' }, 'name'],
  ])('requires an issue link, an end date and a name: %o', (bad, field) => {
    const parsed = qaConfigSchema.safeParse({ flaky: { quarantine: [bad] } })
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues[0]?.path).toEqual(['flaky', 'quarantine', 0, field])
  })
})

describe('autoMerge', () => {
  it('treats gate, workflows, agent rules and release scripts as high risk by default', () => {
    expect(defineQaConfig().autoMerge.highRiskPaths).toEqual(
      expect.arrayContaining([
        '.github/**',
        'qa.config.*',
        'CLAUDE.md',
        'packages/gate/src/**',
        'packages/core/src/config.ts',
      ]),
    )
  })

  it('rejects a non-positive line limit', () => {
    expect(qaConfigSchema.safeParse({ autoMerge: { maxChangedLines: 0 } }).success).toBe(false)
  })
})

describe('projects', () => {
  const unitReports = [
    { format: 'junit' as const, path: 'app/build/test-results/**/*.xml', tool: 'gradle' },
  ]
  const android = {
    dir: 'apps/sample-android',
    platform: 'android' as const,
    commands: { unit: './gradlew test' },
    reports: { unit: unitReports },
  }

  it('fills defaults for a declared project', () => {
    expect(defineQaConfig({ projects: [android] }).projects).toEqual([
      {
        ...android,
        tests: [],
        reports: { unit: unitReports, e2e: [], coverage: [], mutation: [] },
      },
    ])
    expect(defineQaConfig().projects).toEqual([])
  })

  it('defaults coverage and mutation source roots to the project folder', () => {
    const [project] = defineQaConfig({
      projects: [
        {
          dir: 'apps/x',
          platform: 'ios',
          reports: {
            coverage: [{ format: 'cobertura', path: 'c.xml' }],
            mutation: [{ format: 'pit', path: 'm.xml' }],
          },
        },
      ],
    }).projects
    expect(project?.reports.coverage[0]?.sourceRoot).toBe('.')
    expect(project?.reports.mutation[0]?.sourceRoot).toBe('.')
  })

  it('accepts StrykerJS mutation reports for non-workspace JS projects', () => {
    const [project] = defineQaConfig({
      projects: [
        {
          dir: 'apps/rn',
          platform: 'react-native',
          reports: { mutation: [{ format: 'stryker', path: 'reports/mutation/mutation.json' }] },
        },
      ],
    }).projects
    expect(project?.reports.mutation[0]).toEqual({
      format: 'stryker',
      path: 'reports/mutation/mutation.json',
      sourceRoot: '.',
    })
    expect(
      qaConfigSchema.safeParse({
        projects: [
          {
            dir: 'apps/rn',
            platform: 'react-native',
            reports: { mutation: [{ format: 'muter', path: 'm' }] },
          },
        ],
      }).success,
    ).toBe(false)
  })

  it.each(['sample-android', 'apps/a/b', 'apps/my app', ''])(
    'requires <folder>/<name> dirs: %j',
    (dir) => {
      expect(qaConfigSchema.safeParse({ projects: [{ ...android, dir }] }).success).toBe(false)
    },
  )

  it('rejects unknown platforms or formats and duplicate dirs', () => {
    expect(
      qaConfigSchema.safeParse({ projects: [{ ...android, platform: 'symbian' }] }).success,
    ).toBe(false)
    expect(
      qaConfigSchema.safeParse({
        projects: [{ ...android, reports: { unit: [{ format: 'trx', path: 'x' }] } }],
      }).success,
    ).toBe(false)
    const duplicate = qaConfigSchema.safeParse({
      projects: [android, { ...android, platform: 'ios' }],
    })
    expect(duplicate.error?.issues[0]?.message).toBe('project dirs must be unique')
  })

  it('accepts a module graph with tasks and triggers, filling defaults', () => {
    const [project] = defineQaConfig({
      projects: [
        {
          ...android,
          commands: { unit: './gradlew {modules}' },
          modules: { graph: 'gradle', tasks: { ':core': { unit: ':core:test' } } },
        },
      ],
    }).projects
    expect(project?.modules).toEqual({
      graph: 'gradle',
      tasks: { ':core': { unit: ':core:test' } },
      triggers: {},
    })
  })

  it('accepts SwiftPM target names for a swiftpm graph', () => {
    const [project] = defineQaConfig({
      projects: [
        {
          ...android,
          platform: 'ios',
          modules: { graph: 'swiftpm', triggers: { unit: ['CartCore', 'CartCoreTests'] } },
        },
      ],
    }).projects
    expect(project?.modules).toEqual({
      graph: 'swiftpm',
      tasks: {},
      triggers: { unit: ['CartCore', 'CartCoreTests'] },
    })
  })

  it('requires modules when a command uses {modules}, and Gradle paths as module names', () => {
    const missing = qaConfigSchema.safeParse({
      projects: [{ ...android, commands: { unit: './gradlew {modules}' } }],
    })
    expect(missing.error?.issues[0]?.message).toBe(
      'a command uses {modules}, so the project needs `modules`',
    )
    for (const modules of [
      { graph: 'gradle', tasks: { core: { unit: ':core:test' } } },
      { graph: 'gradle', triggers: { e2e: ['app'] } },
      { graph: 'maven' },
      { graph: 'swiftpm', triggers: { e2e: [':core'] } },
    ]) {
      expect(qaConfigSchema.safeParse({ projects: [{ ...android, modules }] }).success).toBe(false)
    }
  })
})
