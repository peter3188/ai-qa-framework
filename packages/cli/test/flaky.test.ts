import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { flakyReportSchema } from '@aqf/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flaky } from '../src/commands/flaky.ts'
import { run } from '../src/index.ts'

let cwd: string
const write = async (path: string, content: string) => {
  await mkdir(dirname(join(cwd, path)), { recursive: true })
  await writeFile(join(cwd, path), content)
}
// One Vitest JSON report per nightly run, with the given status of the "cart total" test.
const vitestRun = (status: 'passed' | 'failed') =>
  JSON.stringify({
    startTime: 1,
    testResults: [
      {
        name: join(cwd, 'apps/web/test/cart.test.ts'),
        assertionResults: [
          { ancestorTitles: [], title: 'cart total', status, duration: 1 },
          { ancestorTitles: [], title: 'stable', status: 'passed', duration: 1 },
        ],
      },
    ],
  })

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'aqf-flaky-'))
  await write('run-1/vitest.json', vitestRun('passed'))
  await write('run-2/vitest.json', vitestRun('failed'))
})
afterEach(() => rm(cwd, { recursive: true, force: true }))

const options = {
  vitest: ['run-1/vitest.json', 'run-2/vitest.json'],
  playwright: [],
  out: 'reports/flaky',
  now: new Date('2026-12-13T00:00:00.000Z'),
}

describe('qa flaky', () => {
  it('writes flaky.json / flaky.md and appends the summary', async () => {
    const summary = join(cwd, 'summary.md')
    const result = await flaky({ cwd, ...options, summary, runUrl: 'https://ci/run/3' })

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('## ⚠️ Flaky 테스트 1건')
    expect(result.stdout).toContain(
      '| vitest | cart total | apps/web/test/cart.test.ts | 1 / 1 / 0 | - |',
    )
    const report = flakyReportSchema.parse(
      JSON.parse(await readFile(join(cwd, 'reports/flaky/flaky.json'), 'utf8')),
    )
    expect(report).toMatchObject({ reports: 2, tests: 2 })
    expect(await readFile(join(cwd, 'reports/flaky/flaky.md'), 'utf8')).toBe(result.stdout)
    expect(await readFile(summary, 'utf8')).toBe(result.stdout)
  })

  it('fails with --fail-on-flaky only for tests that are not quarantined', async () => {
    expect((await flaky({ cwd, ...options, failOnFlaky: true })).exitCode).toBe(1)

    await write(
      'qa.config.mjs',
      "export default { flaky: { quarantine: [{ name: 'cart total', issue: 'https://github.com/o/r/issues/1', until: '2026-12-31' }] } }\n",
    )
    const result = await flaky({ cwd, ...options, failOnFlaky: true })
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('| ~2026-12-31 |')
  })

  it('needs at least one report', async () => {
    expect(await flaky({ cwd, ...options, vitest: [] })).toEqual({
      exitCode: 1,
      stdout: 'qa flaky needs --vitest or --playwright reports\n',
    })
  })

  it('is wired into the CLI', async () => {
    const result = await run(
      [
        'flaky',
        '--vitest',
        'run-1/vitest.json',
        '--vitest',
        'run-2/vitest.json',
        '--fail-on-flaky',
        '--out',
        'out',
      ],
      cwd,
    )
    expect(result.exitCode).toBe(1)
    expect(JSON.parse(await readFile(join(cwd, 'out/flaky.json'), 'utf8')).flaky).toHaveLength(1)
  })
})
