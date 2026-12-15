import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { flakyReportSchema } from '@aqf/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flaky, labelled } from '../src/commands/flaky.ts'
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
      stdout: 'qa flaky needs --vitest, --playwright, --junit, --nunit or --declared reports\n',
    })
  })

  // One JUnit report per run (Gradle, Maestro, swift test …) with the given "AC1" status.
  const junitRun = (status: 'passed' | 'failed') =>
    `<testsuite name="QuantityTest"><testcase classname="QuantityTest" name="REQ_001_AC1()">${
      status === 'failed' ? '<failure message="boom"/>' : ''
    }</testcase><testcase classname="QuantityTest" name="stable()"/></testsuite>`
  const nunitRun = (result: 'Passed' | 'Failed') =>
    `<test-run><test-suite type="Assembly" name="Tests"><test-case name="AC1" fullname="Cart.AC1" result="${result}"/></test-suite></test-run>`

  it('compares JUnit and NUnit runs under the given tool label', async () => {
    await write('a/TEST-q.xml', junitRun('passed'))
    await write('b/TEST-q.xml', junitRun('failed'))
    await write('a/nunit.xml', nunitRun('Passed'))
    await write('b/nunit.xml', nunitRun('Failed'))
    const result = await flaky({
      cwd,
      ...options,
      vitest: [],
      junit: ['android/gradle=a/TEST-q.xml', 'android/gradle=b/TEST-q.xml'],
      nunit: ['unity/nunit=a/nunit.xml', 'b/nunit.xml'],
    })
    const report = flakyReportSchema.parse(
      JSON.parse(await readFile(join(cwd, 'reports/flaky/flaky.json'), 'utf8')),
    )
    expect(report.reports).toBe(4)
    expect(report.flaky.map((t) => [t.tool, t.name, t.passed, t.failed])).toEqual([
      ['android/gradle', expect.stringContaining('REQ_001_AC1'), 1, 1],
    ])
    // Different labels are different suites: the unlabelled NUnit run is not compared with
    // the `unity/nunit` one.
    expect(result.stdout).not.toContain('unity/nunit')
  })

  it('reads one run per --declared directory with the qa.config project labels', async () => {
    await write(
      'qa.config.mjs',
      `export default ${JSON.stringify({
        projects: [
          {
            dir: 'apps/android',
            platform: 'android',
            reports: {
              unit: [{ format: 'junit', path: 'build/test-results/*.xml', tool: 'gradle' }],
            },
          },
        ],
      })}\n`,
    )
    await write('runs/1/apps/android/build/test-results/TEST-q.xml', junitRun('failed'))
    await write('runs/2/apps/android/build/test-results/TEST-q.xml', junitRun('passed'))
    await write('runs/3/apps/android/build/test-results/TEST-q.xml', junitRun('passed'))
    const result = await flaky({
      cwd,
      ...options,
      vitest: [],
      declared: ['runs/1', 'runs/2', 'runs/3'],
    })
    expect(result.stdout).toContain('android/gradle')
    const report = JSON.parse(await readFile(join(cwd, 'reports/flaky/flaky.json'), 'utf8'))
    expect(report.reports).toBe(3)
    expect(report.flaky).toMatchObject([{ tool: 'android/gradle', runs: 3, passed: 2, failed: 1 }])
  })

  it('splits a label from the path at the first =', () => {
    expect(labelled('android/gradle=runs/1/TEST-a.xml', 'junit')).toEqual({
      tool: 'android/gradle',
      path: 'runs/1/TEST-a.xml',
    })
    expect(labelled('runs/1/TEST-a.xml', 'junit')).toEqual({
      tool: 'junit',
      path: 'runs/1/TEST-a.xml',
    })
    expect(labelled('=x.xml', 'nunit')).toEqual({ tool: 'nunit', path: '=x.xml' })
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

  it('passes --junit, --nunit and --declared from the command line', async () => {
    await write('a/TEST-q.xml', junitRun('passed'))
    await write('b/TEST-q.xml', junitRun('failed'))
    const result = await run(
      [
        'flaky',
        '--junit',
        'ios/swift=a/TEST-q.xml',
        '--junit',
        'ios/swift=b/TEST-q.xml',
        '--out',
        'out',
      ],
      cwd,
    )
    expect(result.exitCode).toBe(0)
    const report = JSON.parse(await readFile(join(cwd, 'out/flaky.json'), 'utf8'))
    expect(report.flaky).toMatchObject([{ tool: 'ios/swift' }])
  })
})
