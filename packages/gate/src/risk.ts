import { matchesGlob } from 'node:path'
import type { AutoMergeConfig, ChangedFile } from '@aqf/core'

/**
 * Risk of a pull request for auto-merge (docs/qa-strategy.md §5.4).
 * `high` waits for a person; `low` merges by itself once CI (the Quality Gate) passes.
 */
export interface RiskInput {
  files: readonly ChangedFile[]
  /** Added + deleted lines. */
  changedLines: number
  /** `package.json` files whose dependencies changed (`path: dependency`). */
  dependencyChanges: readonly string[]
  title: string
  labels: readonly string[]
}

export interface RiskResult {
  level: 'low' | 'high'
  reasons: string[]
}

/** Test files: `test/`, `tests/`, `e2e/`, `__tests__/` folders or `.test.`/`.spec.` names. */
const isTest = (path: string) =>
  /(^|\/)(test|tests|e2e|__tests__)\//.test(path) || /\.(test|spec)\.[^/]+$/.test(path)

const BREAKING = /^[a-z]+(\([^)]*\))?!:/

export function classifyRisk(input: RiskInput, policy: AutoMergeConfig): RiskResult {
  const reasons: string[] = []
  const sensitive = input.files.filter((f) =>
    policy.highRiskPaths.some(
      (glob) =>
        matchesGlob(f.path, glob) || (f.oldPath !== undefined && matchesGlob(f.oldPath, glob)),
    ),
  )
  if (sensitive.length > 0) {
    reasons.push(`판정·보안·배포 관련 파일 변경: ${sensitive.map((f) => f.path).join(', ')}`)
  }
  if (input.dependencyChanges.length > 0) {
    reasons.push(`의존성 변경: ${input.dependencyChanges.join(', ')}`)
  }
  const deletedTests = input.files.filter((f) => f.status === 'deleted' && isTest(f.path))
  if (deletedTests.length > 0) {
    reasons.push(`테스트 삭제: ${deletedTests.map((f) => f.path).join(', ')}`)
  }
  if (input.changedLines > policy.maxChangedLines) {
    reasons.push(`변경 ${input.changedLines}줄 (> ${policy.maxChangedLines})`)
  }
  if (BREAKING.test(input.title)) reasons.push(`호환성 깨짐 표시(!): ${input.title}`)
  if (input.labels.includes('risk:high')) reasons.push('risk:high 라벨')
  return { level: reasons.length > 0 ? 'high' : 'low', reasons }
}

/** Added + deleted lines of a `git diff` (file headers excluded). */
export function countChangedLines(unifiedDiff: string): number {
  return unifiedDiff
    .split('\n')
    .filter((line) => /^[+-]/.test(line) && !/^(\+\+\+|---) /.test(line)).length
}

type Manifest = Record<string, Record<string, string> | undefined>
const SECTIONS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']

/** Dependencies added, removed or re-ranged between two `package.json` texts. */
export function dependencyDiff(before: string | undefined, after: string | undefined): string[] {
  const parse = (text: string | undefined): Manifest => {
    if (!text) return {}
    try {
      return JSON.parse(text) as Manifest
    } catch {
      return {}
    }
  }
  const a = parse(before)
  const b = parse(after)
  const changes: string[] = []
  for (const section of SECTIONS) {
    const names = new Set([...Object.keys(a[section] ?? {}), ...Object.keys(b[section] ?? {})])
    for (const name of [...names].sort()) {
      const from = a[section]?.[name]
      const to = b[section]?.[name]
      if (from === to) continue
      changes.push(
        from === undefined
          ? `+${name}@${to}`
          : to === undefined
            ? `-${name}`
            : `${name} ${from} → ${to}`,
      )
    }
  }
  return changes
}
