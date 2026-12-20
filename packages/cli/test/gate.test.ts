import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadQaConfig } from '../src/config.ts'
import { gate, parseJobs } from '../src/commands/gate.ts'

let cwd: string

const write = async (path: string, content: string) => {
  await mkdir(dirname(join(cwd, path)), { recursive: true })
  await writeFile(join(cwd, path), content)
}

const SRC = 'apps/web/app/price.ts'
const DIFF = [
  `diff --git a/${SRC} b/${SRC}`,
  `--- a/${SRC}`,
  `+++ b/${SRC}`,
  '@@ -0,0 +1,5 @@',
  '+export const a = 1',
  '+export const b = 2',
  '+export const c = 3',
  '+export const d = 4',
  '+export const e = 5',
].join('\n')

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'aqf-gate-'))
  await write(
    'apps/web/reports/vitest.json',
    JSON.stringify({
      startTime: 1,
      testResults: [
        {
          name: join(cwd, 'apps/web/test/price.test.ts'),
          assertionResults: [{ ancestorTitles: [], title: 'price', status: 'passed', duration: 1 }],
        },
      ],
    }),
  )
  // lcov paths are relative to the workspace that ran the tests.
  await write(
    'apps/web/coverage/lcov.info',
    'SF:app/price.ts\nDA:1,1\nDA:2,1\nDA:3,1\nDA:4,1\nDA:5,0\nend_of_record\n',
  )
})
afterEach(() => rm(cwd, { recursive: true, force: true }))

const base = {
  vitest: ['apps/web/reports/vitest.json'],
  playwright: [],
  lcov: ['apps/web/coverage/lcov.info'],
  head: 'HEAD',
  out: 'reports/gate',
  jobs: JSON.stringify({ static: { result: 'success' }, unit: { result: 'success' } }),
  now: new Date('2026-12-12T00:00:00.000Z'),
}
const git = (diff: string) => ({ changedFiles: async () => [], unifiedDiff: async () => diff })

describe('qa gate', () => {
  it('passes, writes gate.json / comment.md and appends to the summary', async () => {
    const summary = join(cwd, 'summary.md')
    const result = await gate({ cwd, ...base, base: 'abc', git: git(DIFF), summary })

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('## ✅ Quality Gate 통과')
    expect(result.stdout).toContain('80% (4/5줄)')
    const report = JSON.parse(await readFile(join(cwd, 'reports/gate/gate.json'), 'utf8'))
    expect(report.metrics).toMatchObject({ diffCoverage: 80, lineCoverage: 80, tests: 1 })
    expect(await readFile(join(cwd, 'reports/gate/comment.md'), 'utf8')).toBe(result.stdout)
    expect(await readFile(summary, 'utf8')).toBe(result.stdout)
  })

  it('fails when a qa.config raises the diff coverage threshold', async () => {
    await write('qa.config.mjs', 'export default { gate: { diffCoverage: 90 } }\n')
    const result = await gate({ cwd, ...base, base: 'abc', git: git(DIFF) })

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('| ❌ | G5 Diff coverage ≥ 90% | error | 80% (4/5줄) |')
    expect(result.stdout).toContain('apps/web/app/price.ts: 5행 미커버')
  })

  it('skips diff based rules without a base, or for an all-zero base (first push)', async () => {
    for (const options of [{}, { base: '0000000000000000000000000000000000000000' }]) {
      const result = await gate({ cwd, ...base, ...options, git: git(DIFF) })
      expect(result.stdout).toContain('| ⏭️ | G5')
    }
  })

  it('notes a failing git diff instead of crashing', async () => {
    const broken = {
      changedFiles: async () => [],
      unifiedDiff: async () => {
        throw new Error('fatal: bad revision\nmore')
      },
    }
    const result = await gate({ cwd, ...base, base: 'abc', git: broken })
    expect(result.stdout).toContain('> git diff 실패, 변경 기반 규칙 건너뜀: fatal: bad revision')
  })

  it('notes unreadable optional reports', async () => {
    const result = await gate({ cwd, ...base, trace: 'missing/trace.json' })
    expect(result.stdout).toContain(
      '> 추적성 리포트(missing/trace.json)를 읽지 못해 관련 규칙 건너뜀',
    )
  })

  describe('G6 baseline from the QA dashboard history (--baseline)', () => {
    const run = (id: string, ref: string, lineCoverage: number | null, pr?: number) => ({
      id,
      sha: 'abcdef1',
      ref,
      event: pr ? 'pull_request' : 'push',
      createdAt: `2026-12-1${id}T00:00:00.000Z`,
      ...(pr ? { pr } : {}),
      passed: true,
      metrics: {
        tests: 1,
        failedTests: 0,
        skippedTests: 0,
        flakyTests: 0,
        diffCoverage: null,
        lineCoverage,
        mutationScore: null,
        criteriaCoverage: null,
        selectedUnitTests: null,
        totalUnitTests: null,
      },
    })
    const history = async (...runs: ReturnType<typeof run>[]) => {
      await write(
        'qa-data/index.json',
        JSON.stringify({ schemaVersion: 1, updatedAt: '2026-12-13T00:00:00.000Z', runs }),
      )
      return 'qa-data/index.json'
    }

    it('warns when coverage dropped more than allowed against the newest main run', async () => {
      const baseline = await history(run('3', 'main', 85), run('2', 'main', 70))
      const result = await gate({ cwd, ...base, baseline })
      expect(result.stdout).toContain('80% (기준선 85%, 변화 -5%p)')
      expect(result.stdout).toMatch(/\| ⚠️ \| G6/)
      // G6 is a warning: the gate still passes.
      expect(result.exitCode).toBe(0)
    })

    it('passes within the allowed drop and ignores PR runs and runs without coverage', async () => {
      const baseline = await history(
        run('5', 'main', 99, 7),
        run('4', 'main', null),
        run('3', 'main', 80.5),
      )
      const result = await gate({ cwd, ...base, baseline })
      expect(result.stdout).toContain(
        '| ✅ | G6 전체 라인 커버리지 | warn | 80% (기준선 80.5%, 변화 -0.5%p) |',
      )
    })

    it('notes when the history has no base branch run', async () => {
      const baseline = await history(run('3', 'feature/x', 90))
      const result = await gate({ cwd, ...base, baseline })
      expect(result.stdout).toContain(
        '> 기준선에 main 브랜치의 커버리지 기록이 없어 G6 비교를 건너뜀',
      )
      expect(result.stdout).toContain('| ⏭️ | G6')
    })

    it('uses qa.config baseBranch', async () => {
      await write('qa.config.mjs', "export default { baseBranch: 'develop' }\n")
      const baseline = await history(run('3', 'main', 95), run('2', 'develop', 81))
      const result = await gate({ cwd, ...base, baseline })
      expect(result.stdout).toContain('(기준선 81%, 변화 -1%p)')
    })

    it('notes an unreadable history', async () => {
      await write('bad.json', '{"runs": 1}')
      const result = await gate({ cwd, ...base, baseline: 'bad.json' })
      expect(result.stdout).toContain(
        '> 기준선(qa-data index.json)(bad.json)를 읽지 못해 관련 규칙 건너뜀',
      )
    })
  })

  it('reads black-box findings for G11·G12 and counts ids in incident documents as promoted', async () => {
    const finding = (id: string, verdict: string) => ({
      id,
      verdict,
      title: `결함 ${id}`,
      severity: 'sev3',
      refs: ['REQ-008:AC2'],
      oracle: 'specification',
      expected: 'x',
      source: 'REQ-008:AC2',
      actual: 'y',
      steps: [],
      actions: [],
      reproduction: { attempts: 3, reproduced: 3 },
      evidence: {},
      url: 'http://localhost:3200/cart',
    })
    await write(
      '.qa/explore/r1/findings.json',
      JSON.stringify([finding('F-r1-1', 'confirmed'), finding('F-r1-2', 'confirmed')]),
    )
    await write(
      '.qa/explore/r2/findings.json',
      JSON.stringify([finding('F-r1-1', 'confirmed'), finding('F-r2-1', 'suspected')]),
    )
    await write(
      'incidents/INC-2026-003.md',
      '블랙박스 탐색(`qa explore`) 실행 `r1`의 F-r1-1에서 생성했습니다.\n',
    )
    const result = await gate({
      cwd,
      ...base,
      explore: ['.qa/explore/r1/findings.json', '.qa/explore/r2/findings.json', 'missing.json'],
    })
    expect(result.exitCode).toBe(0)
    const report = JSON.parse(await readFile(join(cwd, 'reports/gate/gate.json'), 'utf8'))
    const byId = (id: string) => report.rules.find((r: { id: string }) => r.id === id)
    expect(byId('G11')).toMatchObject({
      level: 'warn',
      status: 'failed',
      summary: '확정 결함 2건 (의심 1건 · 기획 확인 0건)',
    })
    expect(byId('G12')).toMatchObject({ status: 'failed', summary: '전환 대기 1건 / 확정 2건' })
    expect(byId('G12').details[0]).toContain('qa explore promote --finding F-r1-2')
    expect(result.stdout).toContain('> 탐색 결과(missing.json)를 읽지 못해 관련 규칙 건너뜀')

    await gate({ cwd, ...base })
    const plain = JSON.parse(await readFile(join(cwd, 'reports/gate/gate.json'), 'utf8'))
    expect(plain.rules.find((r: { id: string }) => r.id === 'G11').status).toBe('skipped')
  })

  it('adds the run link', async () => {
    const result = await gate({ cwd, ...base, runUrl: 'https://ci/run/9' })
    expect(result.stdout).toContain('[CI 실행 보기](https://ci/run/9)')
  })
})

describe('parseJobs', () => {
  it('accepts GitHub needs JSON and plain maps', () => {
    expect(parseJobs('{"unit":{"result":"failure","outputs":{}},"e2e":"success"}')).toEqual({
      unit: 'failure',
      e2e: 'success',
    })
    expect(parseJobs('{"x":{}}')).toEqual({ x: 'unknown' })
    expect(parseJobs(undefined)).toEqual({})
  })
})

describe('loadQaConfig', () => {
  it('returns defaults without a config file', async () => {
    expect((await loadQaConfig(cwd)).gate.diffCoverage).toBe(80)
  })

  it('validates the config file', async () => {
    await write('qa.config.mjs', 'export default { gate: { diffCoverage: 150 } }\n')
    await expect(loadQaConfig(cwd)).rejects.toThrow()
  })
})
