import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  ActionOutcome,
  BrowserAction,
  BrowserDriver,
  BrowserEvent,
  Observation,
  ProcessRunner,
} from '@aqf/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { run } from '../src/index.ts'
import { exploreRun, genericJudge } from '../src/commands/explore.ts'

const BASE = 'http://127.0.0.1:3100'

/** One page with a button that answers 500, and a heading that shows NaN after it. */
function fakeDriver(calls: string[] = []): BrowserDriver {
  let pending: BrowserEvent[] = []
  let broken = false
  return {
    name: 'fake',
    open: async (env) => {
      calls.push(`open ${env.baseUrl}`)
    },
    observe: async (): Promise<Observation> => {
      const events = pending
      pending = []
      return {
        url: `${BASE}/`,
        title: 'Home',
        snapshot: broken
          ? '- heading "Total: NaN"\n- button "Buy"'
          : '- heading "Total: 0"\n- button "Buy"',
        elements: [{ ref: 'e1', role: 'button', name: 'Buy', disabled: false }],
        events,
      }
    },
    act: async (action: BrowserAction): Promise<ActionOutcome> => {
      calls.push(action.kind)
      if (action.kind === 'click') {
        broken = true
        pending.push({
          kind: 'response',
          method: 'POST',
          url: `${BASE}/api/buy`,
          status: 500,
          resourceType: 'fetch',
        })
      }
      return { ok: true, durationMs: 1 }
    },
    locatorOf: () => ({ role: 'button', name: 'Buy', nth: 0 }),
    startTrace: async () => {},
    stopTrace: async () => null,
    close: async () => {
      calls.push('close')
    },
  }
}

let cwd: string
const config = async (blackbox: unknown) =>
  writeFile(join(cwd, 'qa.config.mjs'), `export default ${JSON.stringify({ blackbox })}\n`)
const ENV = { name: 'local', baseUrl: `${BASE}/` }
const fixedNow = () => new Date('2026-12-13T01:02:03.000Z')

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'aqf-explore-cli-'))
})
afterEach(() => rm(cwd, { recursive: true, force: true }))

describe('qa explore run: refusals (docs/blackbox-qa.md §9.1)', () => {
  it('refuses an environment that is not declared', async () => {
    await config({ environments: [ENV] })
    const result = await exploreRun({ cwd, env: 'staging', driver: fakeDriver() })
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain(
      '환경 "staging" 이(가) qa.config blackbox.environments 에 없습니다. 선언된 환경: local',
    )
    expect(result.stdout).toContain('탐색을 시작하지 않았습니다.')
    expect((await exploreRun({ cwd, env: 'x', driver: fakeDriver() })).stdout).toContain(
      '선언된 환경: local',
    )
  })

  it('says when no environment is declared at all', async () => {
    expect((await exploreRun({ cwd, env: 'local', driver: fakeDriver() })).stdout).toContain(
      '선언된 환경: (없음)',
    )
  })

  it('refuses production and denied hosts before opening a browser', async () => {
    const calls: string[] = []
    await config({
      environments: [
        { ...ENV, production: true },
        { name: 'www', baseUrl: 'https://www.example.com/' },
      ],
    })
    const prod = await exploreRun({ cwd, env: 'local', driver: fakeDriver(calls) })
    expect(prod).toMatchObject({ exitCode: 1 })
    expect(prod.stdout).toContain('local: production 환경은 탐색하지 않습니다')
    const www = await exploreRun({ cwd, env: 'www', driver: fakeDriver(calls) })
    expect(www.stdout).toContain('거부 목록(www.*)')
    expect(calls).toEqual([])
  })

  it('refuses a run id that is not path-safe', async () => {
    await config({ environments: [ENV] })
    const result = await exploreRun({ cwd, env: 'local', runId: '../x', driver: fakeDriver() })
    expect(result).toMatchObject({ exitCode: 1 })
    expect(result.stdout).toContain('run id must be letters')
  })
})

describe('qa explore run', () => {
  it('explores with the generic oracles, replays the findings and writes run.json, report.md and the journal', async () => {
    await config({ environments: [ENV] })
    const calls: string[] = []
    const summary = join(cwd, 'summary.md')
    const result = await exploreRun({
      cwd,
      env: 'local',
      runId: 'r1',
      maxSteps: 3,
      summary,
      driver: fakeDriver(calls),
      now: fixedNow,
    })
    expect(result.exitCode).toBe(0)
    expect(calls[0]).toBe(`open ${BASE}/`)
    expect(calls.at(-1)).toBe('close')

    const dir = join(cwd, '.qa/explore/r1')
    const runJson = JSON.parse(await readFile(join(dir, 'run.json'), 'utf8'))
    expect(
      runJson.findings.map((f: { oracle: string; verdict: string }) => [f.oracle, f.verdict]),
    ).toEqual([
      // Deterministic oracles whose failure every replay (no LLM) reproduced (ADR-025).
      ['http-5xx', 'confirmed'],
      ['raw-value-leak', 'confirmed'],
    ])
    expect(runJson.findings[0].reproduction).toEqual({ attempts: 3, reproduced: 3 })
    // Exploration steps (≤ 3) + one replayed click per attempt and finding.
    expect(runJson.usage.steps).toBeLessThanOrEqual(3 + 2 * 3)
    expect(calls.filter((c) => c.startsWith('open'))).toHaveLength(1 + 2 * 3)
    expect(JSON.parse(await readFile(join(dir, 'findings.json'), 'utf8'))).toHaveLength(2)
    expect(await readFile(join(dir, 'report.md'), 'utf8')).toBe(await readFile(summary, 'utf8'))
    expect(result.stdout).toContain('## 블랙박스 탐색 r1')
    expect(result.stdout).toContain(`결과: ${dir}`)
    expect(await readFile(join(dir, 'journal.ndjson'), 'utf8')).toContain('"type":"start"')
  })

  it('names runs by time when no id is given, under --out', async () => {
    await config({ environments: [ENV] })
    const result = await exploreRun({
      cwd,
      env: 'local',
      out: 'runs',
      maxSteps: 1,
      driver: fakeDriver(),
      now: fixedNow,
    })
    expect(result.stdout).toMatch(/결과: .*runs\/20261213-010203-[a-z0-9]{1,4}\n$/)
  })

  it('resets test data before and after, and refuses to start when the reset fails', async () => {
    await config({ environments: [{ ...ENV, resetCommand: 'npm run reset' }] })
    const commands: string[] = []
    const runner = (code: number): ProcessRunner => ({
      run: async (command, args) => {
        commands.push(`${command} ${args.join(' ')}`)
        return code
      },
      capture: async () => ({ code: 0, output: '' }),
    })
    const ok = await exploreRun({
      cwd,
      env: 'local',
      runId: 'r2',
      maxSteps: 1,
      driver: fakeDriver(),
      runner: runner(0),
    })
    expect(ok.exitCode).toBe(0)
    // Before, before every replay (2 findings × 3), after.
    expect(commands).toEqual(Array.from({ length: 8 }, () => 'sh -c npm run reset'))

    const calls: string[] = []
    const failed = await exploreRun({
      cwd,
      env: 'local',
      runId: 'r3',
      driver: fakeDriver(calls),
      runner: runner(2),
    })
    expect(failed.exitCode).toBe(1)
    expect(failed.stdout).toContain('resetCommand 가 실패했습니다: npm run reset')
    expect(calls).toEqual([])
  })

  it('checks its arguments', async () => {
    expect((await run(['explore', 'run'], cwd)).stdout).toContain('explore run needs --env <name>')
    for (const bad of ['1.5', 'many']) {
      const result = await run(['explore', 'run', '--env', 'local', '--max-steps', bad], cwd)
      expect(result.exitCode, bad).toBe(1)
      expect(result.stdout).toContain(`--max-steps must be 0 or a positive integer (got ${bad})`)
    }
    // A declared-environment check happens before any browser is needed.
    const refused = await run(
      ['explore', 'run', '--env', 'nope', '--max-steps', '2', '--run-id', 'x', '--out', 'o'],
      cwd,
    )
    expect(refused.stdout).toContain('환경 "nope"')
  })
})

describe('genericJudge', () => {
  it('uses the generic oracles and the ADR-025 verdict rules', async () => {
    const after: Observation = {
      url: `${BASE}/`,
      title: 't',
      snapshot: '',
      elements: [],
      events: [{ kind: 'page-error', message: 'boom' }],
    }
    const results = await genericJudge.check({ before: null, action: null, outcome: null, after })
    const failed = results.filter((r) => !r.passed)
    expect(failed.map((r) => r.oracle)).toEqual(['uncaught-exception'])
    expect(genericJudge.verdictOf(failed[0] as (typeof failed)[number])).toBe('suspected')
    expect(genericJudge.key(failed[0] as (typeof failed)[number], 's')).toBe(
      'uncaught-exception|s|boom',
    )
  })
})
