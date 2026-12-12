import { impactReportSchema } from '@aqf/core'
import { matchesGlob } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fromStrykerJson, planMutation, strykerWorkspaceOf } from '../src/index.ts'

// Shape taken from a real StrykerJS 10.1 JSON report.
const STRYKER = {
  schemaVersion: '2',
  thresholds: { high: 75, low: 60 },
  files: {
    'src/b.ts': {
      language: 'typescript',
      source: '...',
      mutants: [
        {
          id: '1',
          mutatorName: 'ConditionalExpression',
          replacement: 'true',
          status: 'Killed',
          location: { start: { line: 4, column: 7 }, end: { line: 4, column: 20 } },
        },
        {
          id: '2',
          mutatorName: 'BlockStatement',
          replacement: '{}',
          status: 'NoCoverage',
          location: { start: { line: 9, column: 1 }, end: { line: 11, column: 2 } },
        },
        {
          id: '3',
          mutatorName: 'StringLiteral',
          status: 'SomethingNew',
          location: { start: { line: 0, column: 0 }, end: { line: 0, column: 1 } },
        },
      ],
    },
    'src/a.ts': { language: 'typescript', source: '', mutants: [] },
  },
}

describe('fromStrykerJson', () => {
  it('makes paths repository-relative, sorts files and keeps line, status and mutator', () => {
    expect(fromStrykerJson(STRYKER, { workspaceDir: 'packages/core' })).toEqual({
      tool: 'stryker',
      files: [
        { path: 'packages/core/src/a.ts', mutants: [] },
        {
          path: 'packages/core/src/b.ts',
          mutants: [
            { line: 4, status: 'Killed', mutator: 'ConditionalExpression', replacement: 'true' },
            { line: 9, status: 'NoCoverage', mutator: 'BlockStatement', replacement: '{}' },
            { line: 1, status: 'Pending', mutator: 'StringLiteral' },
          ],
        },
      ],
    })
  })

  it('rejects something that is not a Stryker report', () => {
    expect(() => fromStrykerJson({ suites: [] }, { workspaceDir: 'x' })).toThrow()
  })

  it('derives the workspace from the report path', () => {
    expect(strykerWorkspaceOf('apps/sample-app/reports/mutation/mutation.json')).toBe(
      'apps/sample-app',
    )
  })
})

describe('planMutation', () => {
  const report = impactReportSchema.parse({
    generatedAt: 'x',
    base: 'b',
    head: 'h',
    changedFiles: [
      { path: 'packages/core/src/config.ts', status: 'modified' },
      { path: 'packages/core/src/index.ts', status: 'modified' },
      { path: 'packages/core/test/config.test.ts', status: 'modified' },
      { path: 'packages/core/src/old.ts', status: 'deleted' },
      { path: 'apps/web/app/components/A.vue', status: 'added' },
      { path: 'docs/a.md', status: 'modified' },
    ],
    fullRunReasons: [],
    unit: { mode: 'selected', projects: [] },
    e2e: { mode: 'none', projects: [], reasons: [] },
    requirements: [],
    affectedFiles: [],
  })
  const mutate = new Map([
    ['packages/core', ['src/**/*.ts', '!src/index.ts']],
    ['apps/web', ['app/components/**/*.vue']],
    ['packages/lib', ['src/**/*.ts']],
  ])

  it('mutates only changed files matching each workspace mutate globs', () => {
    expect(planMutation(report, { scope: 'changed', mutate, matches: matchesGlob })).toEqual([
      {
        command: 'npx',
        args: ['stryker', 'run', '--mutate', 'src/config.ts'],
        cwd: 'packages/core',
        label: 'mutation: packages/core (1 changed file(s))',
      },
      {
        command: 'npx',
        args: ['stryker', 'run', '--mutate', 'app/components/A.vue'],
        cwd: 'apps/web',
        label: 'mutation: apps/web (1 changed file(s))',
      },
    ])
  })

  it('mutates every workspace in all scope', () => {
    const steps = planMutation(report, { scope: 'all', mutate, matches: matchesGlob })
    expect(steps.map((s) => [s.cwd, s.args.join(' ')])).toEqual([
      ['packages/core', 'stryker run'],
      ['apps/web', 'stryker run'],
      ['packages/lib', 'stryker run'],
    ])
  })
})
