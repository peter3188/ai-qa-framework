import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { run } from '../src/index.ts'

const REQ = `---
id: REQ-001
title: 수량 검증
priority: high
---

## 수용 기준

- AC1: 1~99 허용
- AC2: 0 거부
`

const vitestReport = (cwd: string) => ({
  startTime: 1000,
  testResults: [
    {
      name: join(cwd, 'apps/web/test/cart.test.ts'),
      endTime: 2000,
      assertionResults: [
        { ancestorTitles: [], title: '[REQ-001:AC1] accepts 1', status: 'passed', duration: 1 },
        { ancestorTitles: [], title: '[REQ-777] unknown', status: 'passed', duration: 1 },
      ],
    },
  ],
})

const playwrightReport = (cwd: string) => ({
  config: { rootDir: join(cwd, 'apps/web/e2e') },
  suites: [
    {
      title: 'cart.spec.ts',
      file: 'cart.spec.ts',
      specs: [
        {
          title: 'rejects 0',
          file: 'cart.spec.ts',
          tags: ['REQ-001:AC2'],
          tests: [{ projectName: 'chromium', status: 'expected', results: [{ duration: 5 }] }],
        },
      ],
    },
  ],
  stats: { startTime: '2026-12-12T00:00:00.000Z', duration: 5 },
})

let cwd: string

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'aqf-cli-'))
  await mkdir(join(cwd, 'requirements'))
  await mkdir(join(cwd, 'reports'))
  await writeFile(join(cwd, 'requirements', 'REQ-001.md'), REQ)
  await writeFile(join(cwd, 'reports', 'vitest.json'), JSON.stringify(vitestReport(cwd)))
  await writeFile(join(cwd, 'reports', 'e2e.json'), JSON.stringify(playwrightReport(cwd)))
})

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true })
})

describe('qa (no command)', () => {
  it('prints help and fails without a command', async () => {
    const result = await run([], cwd)
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('Usage:')
  })

  it('prints help and succeeds with --help', async () => {
    expect((await run(['--help'], cwd)).exitCode).toBe(0)
  })

  it('rejects unknown commands', async () => {
    const result = await run(['deploy'], cwd)
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('unknown command: deploy')
  })
})

describe('qa req lint', () => {
  it('passes for valid requirements', async () => {
    const result = await run(['req', 'lint'], cwd)
    expect(result).toEqual({ exitCode: 0, stdout: '1 requirement(s), 0 error(s), 0 warning(s)\n' })
  })

  it('fails and lists errors for invalid requirements', async () => {
    await writeFile(join(cwd, 'requirements', 'REQ-002.md'), REQ)

    const result = await run(['req', 'lint'], cwd)
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain(
      `✖ ${join('requirements', 'REQ-002.md')}: file name must match the id (REQ-001.md)`,
    )
  })

  it('uses --dir', async () => {
    await mkdir(join(cwd, 'specs'))
    const result = await run(['req', 'lint', '--dir', 'specs'], cwd)
    expect(result.stdout).toContain('0 requirement(s)')
  })
})

describe('qa trace', () => {
  const args = ['trace', '--vitest', 'reports/vitest.json', '--playwright', 'reports/e2e.json']

  it('writes trace.json and trace.md and appends to the summary file', async () => {
    const summary = join(cwd, 'summary.md')
    await writeFile(summary, '# existing\n')

    const result = await run([...args, '--summary', summary], cwd)

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('AC 커버리지 **2/2 (100%)**')

    const json = JSON.parse(await readFile(join(cwd, 'reports/trace/trace.json'), 'utf8'))
    expect(json.summary).toMatchObject({ criteria: 2, coveredCriteria: 2, unknownRefs: 1 })
    expect(json.requirements[0].criteria[1].tests[0]).toEqual({
      name: 'rejects 0',
      tool: 'playwright',
      status: 'passed',
      filePath: 'apps/web/e2e/cart.spec.ts',
    })

    const md = await readFile(join(cwd, 'reports/trace/trace.md'), 'utf8')
    expect(md).toBe(result.stdout)
    expect(await readFile(summary, 'utf8')).toBe(`# existing\n${md}`)
  })

  it('fails on unknown references with --strict', async () => {
    const result = await run([...args, '--strict'], cwd)
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('1 unknown reference(s) (strict mode)')
  })

  it('writes to --out', async () => {
    await run([...args, '--out', 'out/x'], cwd)
    await expect(readFile(join(cwd, 'out/x/trace.json'), 'utf8')).resolves.toContain('REQ-001')
  })

  it('needs at least one report', async () => {
    const result = await run(['trace'], cwd)
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('needs at least one --vitest, --playwright or --results report')
  })

  it('stops when requirements have errors', async () => {
    await writeFile(join(cwd, 'requirements', 'REQ-003.md'), '# broken')
    const result = await run(args, cwd)
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('fix requirement errors first')
  })

  it('explains which report could not be read', async () => {
    await expect(run(['trace', '--vitest', 'reports/missing.json'], cwd)).rejects.toThrow(
      'cannot read report reports/missing.json',
    )
  })
})
