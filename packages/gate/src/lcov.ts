import { dirname, isAbsolute, join, relative, sep } from 'node:path'

/** Repository-relative file → (line → hit count) for instrumented lines. */
export type LineCoverage = Map<string, Map<number, number>>

const posix = (path: string) => path.split(sep).join('/')

/**
 * Parses an lcov file. `SF:` paths may be absolute or relative to the directory the
 * test runner ran in (`workspaceDir`, repository-relative); both become repository-relative.
 */
export function parseLcov(
  text: string,
  options: { repoRoot: string; workspaceDir: string },
): LineCoverage {
  const coverage: LineCoverage = new Map()
  let lines: Map<number, number> | undefined

  for (const raw of text.split(/\r?\n/)) {
    if (raw.startsWith('SF:')) {
      const source = raw.slice(3).trim()
      const absolute = isAbsolute(source)
        ? source
        : join(options.repoRoot, options.workspaceDir, source)
      const file = posix(relative(options.repoRoot, absolute))
      lines = coverage.get(file) ?? new Map()
      coverage.set(file, lines)
    } else if (raw.startsWith('DA:') && lines) {
      const [line, hits] = raw.slice(3).split(',')
      const number = Number(line)
      if (Number.isInteger(number))
        lines.set(number, Math.max(lines.get(number) ?? 0, Number(hits) || 0))
    } else if (raw === 'end_of_record') {
      lines = undefined
    }
  }
  return coverage
}

/** Merges several reports; a line is covered when any report covers it. */
export function mergeCoverage(reports: readonly LineCoverage[]): LineCoverage {
  const merged: LineCoverage = new Map()
  for (const report of reports) {
    for (const [file, lines] of report) {
      const target = merged.get(file) ?? new Map<number, number>()
      for (const [line, hits] of lines) target.set(line, Math.max(target.get(line) ?? 0, hits))
      merged.set(file, target)
    }
  }
  return merged
}

/** `packages/core/coverage/lcov.info` → `packages/core` (the runner's working directory). */
export const workspaceOf = (lcovPath: string) => posix(dirname(dirname(lcovPath)))

export interface CoverageRatio {
  covered: number
  total: number
  /** 0–100 with one decimal, or null when there is nothing to measure. */
  percent: number | null
}

export const ratio = (covered: number, total: number): CoverageRatio => ({
  covered,
  total,
  percent: total === 0 ? null : Math.round((covered / total) * 1000) / 10,
})

/** Line coverage over all instrumented lines. */
export function lineCoverage(coverage: LineCoverage): CoverageRatio {
  let covered = 0
  let total = 0
  for (const lines of coverage.values()) {
    for (const hits of lines.values()) {
      total++
      if (hits > 0) covered++
    }
  }
  return ratio(covered, total)
}
