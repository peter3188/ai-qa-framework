import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ProcessRunner } from '@aqf/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { run } from '../src/index.ts'
import { impact } from '../src/commands/impact.ts'
import { runTests } from '../src/commands/run.ts'

const FILES: Record<string, string> = {
  'package.json': JSON.stringify({ workspaces: ['packages/*'] }),
  'packages/lib/package.json': JSON.stringify({
    name: '@x/lib',
    exports: { '.': './src/index.ts' },
  }),
  'packages/lib/src/index.ts': "export * from './math.ts'\n",
  'packages/lib/src/math.ts': 'export const add = (a: number, b: number) => a + b\n',
  'packages/lib/src/other.ts': 'export const other = 1\n',
  'packages/lib/test/math.test.ts': "import { add } from '../src/index.ts'\n",
  'packages/lib/test/other.test.ts': "import { other } from '../src/other.ts'\n",
  'requirements/REQ-001.md':
    '---\nid: REQ-001\ntitle: Add\npriority: high\ncomponents:\n  - packages/lib/src/math.ts\n---\n\n## 수용 기준\n\n- AC1: adds\n',
}

let cwd: string
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'aqf-cli-impact-'))
  for (const [path, content] of Object.entries(FILES)) {
    await mkdir(dirname(join(cwd, path)), { recursive: true })
    await writeFile(join(cwd, path), content)
  }
})
afterEach(() => rm(cwd, { recursive: true, force: true }))

const git = {
  changedFiles: async () => [{ path: 'packages/lib/src/math.ts', status: 'modified' as const }],
  unifiedDiff: async () => '',
}

describe('qa impact', () => {
  it('writes impact.json / impact.md and appends to the summary', async () => {
    const summary = join(cwd, 'summary.md')
    const result = await impact({
      cwd,
      dir: 'requirements',
      base: 'origin/main',
      head: 'HEAD',
      out: 'reports/impact',
      summary,
      git,
      now: new Date('2026-12-12T00:00:00.000Z'),
    })

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('- 영향 요구사항: REQ-001')
    const report = JSON.parse(await readFile(join(cwd, 'reports/impact/impact.json'), 'utf8'))
    expect(report.unit.projects).toEqual([
      { dir: 'packages/lib', mode: 'selected', tests: ['test/math.test.ts'] },
    ])
    expect(await readFile(join(cwd, 'reports/impact/impact.md'), 'utf8')).toBe(result.stdout)
    expect(await readFile(summary, 'utf8')).toBe(result.stdout)
  })
})

describe('qa impact verify', () => {
  beforeEach(async () => {
    await impact({ cwd, dir: 'requirements', base: 'b', head: 'h', out: 'reports/impact', git })
    const vitest = {
      startTime: 1,
      testResults: [
        {
          name: join(cwd, 'packages/lib/test/other.test.ts'),
          assertionResults: [{ ancestorTitles: [], title: 'other', status: 'failed', duration: 1 }],
        },
      ],
    }
    await writeFile(join(cwd, 'vitest.json'), JSON.stringify(vitest))
  })

  it('reports a failing test outside the selection as a miss', async () => {
    const result = await run(['impact', 'verify', '--vitest', 'vitest.json'], cwd)

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('❌ 누락 1건')
    const verify = JSON.parse(
      await readFile(join(cwd, 'reports/impact/impact-verify.json'), 'utf8'),
    )
    expect(verify.misses).toEqual([
      { tool: 'vitest', test: 'other', filePath: 'packages/lib/test/other.test.ts' },
    ])
  })

  it('fails with --strict when there are misses', async () => {
    const result = await run(['impact', 'verify', '--vitest', 'vitest.json', '--strict'], cwd)
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('1 missed failing test(s)')
  })

  it('explains a missing impact report', async () => {
    await expect(run(['impact', 'verify', '--impact', 'nope.json'], cwd)).rejects.toThrow(
      'cannot read impact report nope.json',
    )
  })
})

describe('qa run', () => {
  beforeEach(async () => {
    await impact({ cwd, dir: 'requirements', base: 'b', head: 'h', out: 'reports/impact', git })
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  })
  afterEach(() => vi.restoreAllMocks())

  const recorder = (codes: number[] = []) => {
    const calls: string[] = []
    const runner: ProcessRunner = {
      run: async (command, args, options) => {
        calls.push(`${options.cwd.slice(cwd.length) || '/'}: ${command} ${args.join(' ')}`)
        return codes.shift() ?? 0
      },
      capture: async () => ({ code: 0, output: '' }),
    }
    return { calls, runner }
  }

  it('runs the selection in enforce mode', async () => {
    const { calls, runner } = recorder()
    const result = await runTests({
      cwd,
      kind: 'unit',
      impact: 'reports/impact/impact.json',
      mode: 'enforce',
      runner,
    })

    expect(calls).toEqual(['/packages/lib: npx vitest run --coverage test/math.test.ts'])
    expect(result).toEqual({
      exitCode: 0,
      stdout: 'unit: enforce mode, 1 step(s)\n✔ unit: packages/lib (1 file(s)) (exit 0)\n',
    })
  })

  it('runs everything in shadow mode and returns the failing exit code', async () => {
    const { calls, runner } = recorder([3])
    const result = await runTests({
      cwd,
      kind: 'unit',
      impact: 'reports/impact/impact.json',
      mode: 'shadow',
      runner,
    })

    expect(calls).toEqual(['/: npm run test:unit'])
    expect(result.exitCode).toBe(3)
  })

  it('says so when nothing is selected', async () => {
    const { runner } = recorder()
    const result = await runTests({
      cwd,
      kind: 'e2e',
      impact: 'reports/impact/impact.json',
      mode: 'enforce',
      runner,
    })
    expect(result.stdout).toContain('nothing selected by the impact analysis')
  })

  it('mutates the changed files of workspaces that have a Stryker config', async () => {
    await writeFile(
      join(cwd, 'packages/lib/stryker.config.json'),
      JSON.stringify({ mutate: ['src/**/*.ts', '!src/index.ts'] }),
    )
    const { calls, runner } = recorder()
    const result = await runTests({
      cwd,
      kind: 'mutation',
      impact: 'reports/impact/impact.json',
      mode: 'enforce',
      scope: 'changed',
      runner,
    })

    expect(calls).toEqual(['/packages/lib: npx stryker run --mutate src/math.ts'])
    expect(result.stdout).toContain('mutation: changed scope, 1 step(s)')
  })

  it('skips mutation for workspaces without a Stryker config', async () => {
    const { calls, runner } = recorder()
    await runTests({
      cwd,
      kind: 'mutation',
      impact: 'reports/impact/impact.json',
      mode: 'enforce',
      runner,
    })
    expect(calls).toEqual([])
  })

  describe('--platform / --dry-run', () => {
    beforeEach(async () => {
      const projects = [
        { dir: 'apps/android', platform: 'android', commands: { unit: 'gradle test' } },
      ]
      await writeFile(
        join(cwd, 'qa.config.mjs'),
        `export default ${JSON.stringify({ projects })}\n`,
      )
    })
    const unit = (platforms?: string[], dryRun = false) => {
      const { calls, runner } = recorder()
      const options = {
        cwd,
        kind: 'unit' as const,
        impact: 'reports/impact/impact.json',
        mode: 'shadow' as const,
        runner,
        dryRun,
      }
      return { calls, result: runTests(platforms ? { ...options, platforms } : options) }
    }

    it('runs npm workspaces and declared projects when no platform is given', async () => {
      const { calls, result } = unit()
      await result
      expect(calls).toEqual(['/: npm run test:unit', '/apps/android: sh -c gradle test'])
    })

    it('runs only the listed platforms', async () => {
      const android = unit(['android'])
      await android.result
      expect(android.calls).toEqual(['/apps/android: sh -c gradle test'])
      const npm = unit(['npm'])
      await npm.result
      expect(npm.calls).toEqual(['/: npm run test:unit'])
      const ios = unit(['ios'])
      expect((await ios.result).stdout).toContain('nothing selected by the impact analysis')
    })

    it('prints the plan without running it', async () => {
      const { calls, result } = unit(['android'], true)
      expect(await result).toEqual({
        exitCode: 0,
        stdout: 'unit: shadow mode, 1 step(s)\n- unit: apps/android (android): sh -c gradle test\n',
      })
      expect(calls).toEqual([])
    })

    it('rejects an unknown platform', async () => {
      const result = await run(['run', 'unit', '--platform', 'npm,windows'], cwd)
      expect(result.exitCode).toBe(1)
      expect(result.stdout).toContain('--platform must list npm or android')
      expect(result.stdout).toContain('(got windows)')
    })

    it('--workspace narrows the plan; the shadow root step is split per npm workspace', async () => {
      const { calls, runner } = recorder()
      const options = {
        cwd,
        kind: 'unit' as const,
        impact: 'reports/impact/impact.json',
        mode: 'shadow' as const,
        runner,
      }
      await runTests({ ...options, workspaces: ['apps/android'] })
      expect(calls).toEqual(['/apps/android: sh -c gradle test'])
      calls.length = 0
      await runTests({ ...options, workspaces: ['packages/lib'] })
      expect(calls).toEqual(['/packages/lib: npm run test:unit'])
    })

    it('--workspace rejects a name that is not a workspace', async () => {
      const result = await run(['run', 'unit', '--workspace', 'packages/lib,packages/nope'], cwd)
      expect(result.exitCode).toBe(1)
      expect(result.stdout).toContain('unknown workspace packages/nope')
    })

    it('--list-workspaces prints the planned workspaces as JSON and runs nothing', async () => {
      await writeFile(
        join(cwd, 'packages/lib/stryker.config.json'),
        JSON.stringify({ mutate: ['src/**/*.ts'] }),
      )
      const result = await run(['run', 'mutation', '--scope', 'all', '--list-workspaces'], cwd)
      expect(result).toEqual({ exitCode: 0, stdout: '["packages/lib"]\n' })
      const narrowed = await run(
        ['run', 'unit', '--workspace', 'apps/android/', '--list-workspaces'],
        cwd,
      )
      expect(narrowed.stdout).toBe('["apps/android"]\n')
    })

    it('passes --platform and --dry-run from the command line', async () => {
      const result = await run(['run', 'e2e', '--platform', 'android', '--dry-run'], cwd)
      expect(result).toEqual({ exitCode: 0, stdout: 'e2e: shadow mode, 0 step(s)\n' })
    })
  })

  it('rejects an unknown mutation scope', async () => {
    const result = await run(['run', 'mutation', '--scope', 'some'], cwd)
    expect(result.stdout).toContain('--scope must be changed or all (got some)')
  })

  it('rejects an unknown mode', async () => {
    const result = await run(['run', 'unit', '--mode', 'fast'], cwd)
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('--mode must be shadow or enforce (got fast)')
  })
})
