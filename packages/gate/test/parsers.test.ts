import { describe, expect, it } from 'vitest'
import {
  lineCoverage,
  mergeCoverage,
  parseLcov,
  parseUnifiedDiff,
  workspaceOf,
} from '../src/index.ts'

// Real `git diff -U0 --no-color --find-renames` output (edit, delete, rename, new file with a space).
const DIFF = [
  'diff --git a/f.ts b/f.ts',
  'index d68dd40..afcc5c2 100644',
  '--- a/f.ts',
  '+++ b/f.ts',
  '@@ -2 +2 @@ a',
  '-b',
  '+B',
  '@@ -3,0 +4,2 @@ c',
  '+new1',
  '+new2',
  'diff --git a/gone.ts b/gone.ts',
  'deleted file mode 100644',
  '--- a/gone.ts',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-x',
  'diff --git a/mv.ts b/moved.ts',
  'similarity index 100%',
  'rename from mv.ts',
  'rename to moved.ts',
  'diff --git a/new file.ts b/new file.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/new file.ts\t',
  '@@ -0,0 +1 @@',
  '+n',
  'diff --git "a/caf\\303\\251.ts" "b/caf\\303\\251.ts"',
  '--- "a/caf\\303\\251.ts"',
  '+++ "b/caf\\303\\251.ts"',
  '@@ -1 +1 @@',
  '-old',
  '+new',
  'diff --git a/img.png b/img.png',
  'Binary files a/img.png and b/img.png differ',
  '',
].join('\n')

describe('parseUnifiedDiff', () => {
  const files = parseUnifiedDiff(DIFF)

  it('tracks added lines with new-file numbers and removed lines with old-file numbers', () => {
    expect(files[0]).toEqual({
      path: 'f.ts',
      added: [
        { line: 2, text: 'B' },
        { line: 4, text: 'new1' },
        { line: 5, text: 'new2' },
      ],
      removed: [{ line: 2, text: 'b' }],
    })
  })

  it('handles deletions, pure renames, trailing tabs, quoted paths and binary files', () => {
    expect(files.map((f) => [f.path, f.added.length, f.removed.length])).toEqual([
      ['f.ts', 3, 1],
      ['gone.ts', 0, 1],
      ['moved.ts', 0, 0],
      ['new file.ts', 1, 0],
      ['caf\\303\\251.ts', 1, 1],
      ['img.png', 0, 0],
    ])
  })

  it('returns nothing for an empty diff', () => {
    expect(parseUnifiedDiff('')).toEqual([])
  })
})

describe('lcov', () => {
  const lcov = [
    'TN:',
    'SF:src/a.ts',
    'DA:1,1',
    'DA:2,0',
    'DA:2,3',
    'end_of_record',
    'SF:/repo/apps/web/app/b.vue',
    'DA:3,0',
    'end_of_record',
  ].join('\n')
  const coverage = parseLcov(lcov, { repoRoot: '/repo', workspaceDir: 'packages/core' })

  it('makes relative and absolute SF paths repository-relative and keeps the highest hit count', () => {
    expect([...coverage].map(([file, lines]) => [file, [...lines]])).toEqual([
      [
        'packages/core/src/a.ts',
        [
          [1, 1],
          [2, 3],
        ],
      ],
      ['apps/web/app/b.vue', [[3, 0]]],
    ])
  })

  it('computes line coverage', () => {
    expect(lineCoverage(coverage)).toEqual({ covered: 2, total: 3, percent: 66.7 })
    expect(lineCoverage(new Map())).toEqual({ covered: 0, total: 0, percent: null })
  })

  it('merges reports: a line is covered when any report covers it', () => {
    const other = parseLcov('SF:/repo/apps/web/app/b.vue\nDA:3,1\nDA:4,0\nend_of_record\n', {
      repoRoot: '/repo',
      workspaceDir: 'apps/web',
    })
    const merged = mergeCoverage([coverage, other])
    expect([...(merged.get('apps/web/app/b.vue') ?? [])]).toEqual([
      [3, 1],
      [4, 0],
    ])
  })

  it('derives the workspace from the lcov path', () => {
    expect(workspaceOf('packages/core/coverage/lcov.info')).toBe('packages/core')
  })
})
