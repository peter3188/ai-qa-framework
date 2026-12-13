import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChangedFile, GitClient } from '@aqf/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { risk } from '../src/commands/risk.ts'
import { run } from '../src/index.ts'

let cwd: string
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'aqf-risk-'))
})
afterEach(() => rm(cwd, { recursive: true, force: true }))

const git = (
  files: ChangedFile[],
  contents: Record<string, string> = {},
  withFileAt = true,
): GitClient => ({
  changedFiles: async () => files,
  unifiedDiff: async () => '+a\n-b\n',
  ...(withFileAt
    ? { fileAt: async (ref: string, path: string) => contents[`${ref}:${path}`] }
    : {}),
})

describe('qa risk', () => {
  it('reports a low-risk change and writes risk.json / risk.md / summary', async () => {
    const summary = join(cwd, 'summary.md')
    const result = await risk({
      cwd,
      base: 'b',
      head: 'h',
      out: 'reports/risk',
      summary,
      git: git([{ path: 'packages/impact/src/graph.ts', status: 'modified' }]),
    })
    expect(result).toEqual({
      exitCode: 0,
      stdout: '### 🟢 위험도 낮음 — CI(Quality Gate) 통과 시 자동 머지\n\n변경 파일 1개, 2줄\n',
    })
    expect(JSON.parse(await readFile(join(cwd, 'reports/risk/risk.json'), 'utf8'))).toEqual({
      level: 'low',
      reasons: [],
    })
    expect(await readFile(join(cwd, 'reports/risk/risk.md'), 'utf8')).toBe(result.stdout)
    expect(await readFile(summary, 'utf8')).toBe(result.stdout)
  })

  it('compares package.json at both commits, following renames', async () => {
    const files: ChangedFile[] = [
      { path: 'packages/runner/package.json', status: 'modified' },
      { path: 'apps/new/package.json', status: 'renamed', oldPath: 'apps/old/package.json' },
      { path: 'apps/web/package.json', status: 'modified' },
    ]
    const contents = {
      'b:packages/runner/package.json': '{"dependencies":{"zod":"^4.1.0"}}',
      'h:packages/runner/package.json':
        '{"dependencies":{"zod":"^4.1.0","fast-xml-parser":"~5.12.1"}}',
      'b:apps/old/package.json': '{"dependencies":{"vue":"^3.5.0"}}',
      'h:apps/new/package.json': '{"dependencies":{"vue":"^3.5.0"}}',
      'b:apps/web/package.json': '{"scripts":{"a":"1"}}',
      'h:apps/web/package.json': '{"scripts":{"a":"2"}}',
    }
    const result = await risk({
      cwd,
      base: 'b',
      head: 'h',
      out: 'out',
      git: git(files, contents),
      title: 'feat: x',
      labels: [],
    })
    expect(result.stdout).toContain('### 🔴 위험도 높음 — 사람 확인 후 머지')
    expect(result.stdout).toContain(
      '- 의존성 변경: packages/runner/package.json: +fast-xml-parser@~5.12.1\n',
    )
  })

  it('assumes a dependency change when it cannot read old versions', async () => {
    const result = await risk({
      cwd,
      base: 'b',
      head: 'h',
      out: 'out',
      git: git([{ path: 'package.json', status: 'modified' }], {}, false),
    })
    expect(result.stdout).toContain('- 의존성 변경: package.json: (비교 불가)')
  })

  it('needs --base on the command line and passes title and labels', async () => {
    expect((await run(['risk'], cwd)).stdout).toContain('risk needs --base <sha>')
    // A real repository is required for the git client: use this checkout's own history.
    const repo = join(import.meta.dirname, '../../..')
    const result = await run(
      [
        'risk',
        '--base',
        'HEAD',
        '--head',
        'HEAD',
        '--title',
        'feat!: x',
        '--labels',
        'a, risk:high',
        '--out',
        join(cwd, 'r'),
      ],
      repo,
    )
    expect(JSON.parse(await readFile(join(cwd, 'r/risk.json'), 'utf8'))).toEqual({
      level: 'high',
      reasons: ['호환성 깨짐 표시(!): feat!: x', 'risk:high 라벨'],
    })
    expect(result.exitCode).toBe(0)
  })
})
