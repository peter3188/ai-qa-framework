import type { ImpactReport, TestRunResult } from '@aqf/core'

export interface Miss {
  tool: string
  test: string
  filePath: string
}

export interface VerifyResult {
  /** Failing tests the selection would have skipped. Must stay at 0. */
  misses: Miss[]
  /** Test files in the full run vs. files the selection kept. */
  unitFiles: { total: number; selected: number }
  e2eFiles: { total: number; selected: number }
}

function selectedFiles(report: ImpactReport, kind: 'unit' | 'e2e'): Set<string> | 'all' {
  const section = report[kind]
  if (section.mode === 'all') return 'all'
  const files = new Set<string>()
  for (const project of section.projects) {
    if (project.mode === 'all') return 'all'
    const list = 'tests' in project ? project.tests : project.specs
    for (const file of list) files.add(`${project.dir}/${file}`)
  }
  return files
}

/**
 * Shadow-mode check: compares a full test run with the impact selection.
 * A failing test whose file was not selected is a miss in the dependency analysis.
 */
export function verifySelection(
  report: ImpactReport,
  runs: readonly TestRunResult[],
): VerifyResult {
  const unit = selectedFiles(report, 'unit')
  const e2e = selectedFiles(report, 'e2e')
  const misses: Miss[] = []
  const seen = { unit: new Set<string>(), e2e: new Set<string>() }

  for (const run of runs) {
    const kind = run.results.tool.name === 'playwright' ? 'e2e' : 'unit'
    const selection = kind === 'e2e' ? e2e : unit
    for (const test of run.results.tests) {
      if (!test.filePath) continue
      seen[kind].add(test.filePath)
      if (selection !== 'all' && test.status === 'failed' && !selection.has(test.filePath)) {
        misses.push({ tool: run.results.tool.name, test: test.name, filePath: test.filePath })
      }
    }
  }

  const count = (kind: 'unit' | 'e2e', selection: Set<string> | 'all') => ({
    total: seen[kind].size,
    selected:
      selection === 'all'
        ? seen[kind].size
        : [...seen[kind]].filter((f) => selection.has(f)).length,
  })

  return { misses, unitFiles: count('unit', unit), e2eFiles: count('e2e', e2e) }
}
