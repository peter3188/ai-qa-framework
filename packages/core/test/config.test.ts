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
