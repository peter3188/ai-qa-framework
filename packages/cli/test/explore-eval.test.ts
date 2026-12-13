import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  evalReportSchema,
  type ActionOutcome,
  type BrowserDriver,
  type BrowserEvent,
  type Observation,
  type ProcessRunner,
} from '@aqf/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { run } from '../src/index.ts'
import {
  applyCommand,
  exploreEval,
  exploreEvalMerge,
  parseShard,
} from '../src/commands/explore-eval.ts'

const BASE = 'http://127.0.0.1:3200'

/**
 * A target whose "Open" button calls /api/item. The fault the runner applied last decides what
 * goes wrong: F01 answers 500, F02 shows NaN, the control build is clean.
 */
function target(active: () => string): () => BrowserDriver {
  return () => {
    let pending: BrowserEvent[] = []
    let text = 'Total: 0'
    return {
      name: 'fake',
      open: async () => {},
      observe: async (): Promise<Observation> => {
        const events = pending
        pending = []
        return {
          url: `${BASE}/`,
          title: 'Shop',
          snapshot: `- heading "${text}"\n- button "Open"`,
          elements: [{ ref: 'e1', role: 'button', name: 'Open', disabled: false }],
          events,
        }
      },
      act: async (action): Promise<ActionOutcome> => {
        if (action.kind === 'click') {
          const fault = active()
          pending.push({
            kind: 'response',
            method: 'GET',
            url: `${BASE}/api/item`,
            status: fault === 'F01' ? 500 : 200,
            resourceType: 'fetch',
          })
          if (fault === 'F02') text = 'Total: NaN'
        }
        return { ok: true, durationMs: 1 }
      },
      locatorOf: () => ({ role: 'button', name: 'Open', nth: 0 }),
      startTrace: async () => {},
      stopTrace: async () => null,
      close: async () => {},
    }
  }
}

const CATALOG = `version: 1
target:
  environment: shop
  apply: "node shop.mjs faults '{faults}' {seed}"
  allowRisky: true
  maxSteps: 4
faults:
  - id: F01
    title: item API answers 500
    ref: REQ-007:AC5
    kind: server-error
    expected: confirmed
    detect: { oracles: [http-5xx], url: /api/item }
  - id: F02
    title: NaN total
    ref: REQ-008:AC3
    kind: raw-value
    expected: confirmed
    heldOut: true
    detect: { oracles: [raw-value-leak], actual: NaN }
  - id: F03
    title: never shows up
    ref: REQ-008:AC2
    kind: validation
    expected: confirmed
    detect: { oracles: ["spec:REQ-008:AC2"] }
`

let cwd: string
let commands: string[]
let active: string
const runner: ProcessRunner = {
  run: async (_command, args) => {
    const line = args[1] ?? ''
    commands.push(line)
    const match = /faults '([^']*)'/.exec(line)
    if (match) active = match[1] ?? ''
    return line.includes('broken') ? 3 : 0
  },
  capture: async () => ({ code: 0, output: '' }),
}
const now = () => new Date('2026-12-13T00:00:00.000Z')

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'aqf-explore-eval-'))
  commands = []
  active = ''
  await writeFile(
    join(cwd, 'qa.config.mjs'),
    `export default ${JSON.stringify({
      blackbox: {
        environments: [
          { name: 'shop', baseUrl: `${BASE}/`, dataPolicy: 'mutable', resetCommand: 'reset-shop' },
        ],
      },
    })}\n`,
  )
  await writeFile(join(cwd, 'faults.yaml'), CATALOG)
})
afterEach(() => rm(cwd, { recursive: true, force: true }))

const evaluate = (extra: Partial<Parameters<typeof exploreEval>[0]> = {}) =>
  exploreEval({
    cwd,
    faults: 'faults.yaml',
    repeat: 2,
    driver: target(() => active),
    runner,
    now,
    ...extra,
  })

describe('helpers', () => {
  it('parses k/n shards', () => {
    expect(parseShard('1/4')).toEqual([1, 4])
    expect(parseShard('4/4')).toEqual([4, 4])
    expect(parseShard('0/4')).toBeUndefined()
    expect(parseShard('5/4')).toBeUndefined()
    expect(parseShard('x')).toBeUndefined()
  })

  it('fills the apply command; the control build has no faults', () => {
    const template = "node shop.mjs faults '{faults}' {seed}"
    expect(applyCommand(template, 'F07', 2)).toBe("node shop.mjs faults 'F07' 2")
    expect(applyCommand(template, 'control', 1)).toBe("node shop.mjs faults '' 1")
  })
})

describe('qa explore eval', () => {
  it('runs the control build and every fault, repeats, and writes eval.json and eval.md', async () => {
    const summary = join(cwd, 'summary.md')
    const result = await evaluate({ summary })
    expect(result.exitCode, result.stdout).toBe(0)

    // Each run: apply the fault, reset before and after; finally the faults are switched off.
    expect(commands.slice(0, 3)).toEqual(["node shop.mjs faults '' 1", 'reset-shop', 'reset-shop'])
    expect(commands.filter((c) => c.startsWith('node'))).toEqual([
      "node shop.mjs faults '' 1",
      "node shop.mjs faults '' 2",
      "node shop.mjs faults 'F01' 1",
      "node shop.mjs faults 'F01' 2",
      "node shop.mjs faults 'F02' 1",
      "node shop.mjs faults 'F02' 2",
      "node shop.mjs faults 'F03' 1",
      "node shop.mjs faults 'F03' 2",
      "node shop.mjs faults '' 1",
    ])

    const report = evalReportSchema.parse(
      JSON.parse(await readFile(join(cwd, 'reports/explore-eval/eval.json'), 'utf8')),
    )
    expect(report.runs.map((r) => r.runId)).toEqual([
      'eval-control-r1',
      'eval-control-r2',
      'eval-f01-r1',
      'eval-f01-r2',
      'eval-f02-r1',
      'eval-f02-r2',
      'eval-f03-r1',
      'eval-f03-r2',
    ])
    expect(report.faults.map((f) => [f.id, f.detected, f.repeats])).toEqual([
      ['F01', 2, 2],
      ['F02', 2, 2],
      ['F03', 0, 2],
    ])
    expect(report.metrics.recall).toBe(0.667)
    expect(report.metrics.recallHeldOut).toBe(1)
    expect(report.metrics.controlFindingsPerRun).toEqual({
      confirmed: 0,
      suspected: 0,
      'spec-question': 0,
    })
    // Every finding came back on every replay without the LLM → confirmed (ADR-025).
    expect(report.metrics.verdictAccuracy).toBe(1)
    expect(report.metrics.reproductionRate).toBe(1)
    expect(report.metrics.cost.llmCalls).toBe(0)
    expect(
      await readFile(join(cwd, 'reports/explore-eval/runs/eval-f01-r1/run.json'), 'utf8'),
    ).toContain('http-5xx')
    expect(await readFile(join(cwd, 'reports/explore-eval/eval.md'), 'utf8')).toContain(
      '## 블랙박스 평가 (shop, deterministic)',
    )
    expect(await readFile(summary, 'utf8')).toContain(
      '| F03 | validation | confirmed | 0/2 | 0/2 |',
    )
  })

  it('selects faults, skips the control build and splits into shards', async () => {
    await evaluate({ only: ['F02'], control: false, repeat: 1 })
    expect(commands.filter((c) => c.startsWith('node'))).toEqual([
      "node shop.mjs faults 'F02' 1",
      "node shop.mjs faults '' 1",
    ])
    commands = []
    await evaluate({ shard: '2/2', repeat: 1, out: 'shard2' })
    const report = evalReportSchema.parse(
      JSON.parse(await readFile(join(cwd, 'shard2/eval.json'), 'utf8')),
    )
    expect(report.runs.map((r) => r.scenario)).toEqual(['F01', 'F03'])
  })

  it('labels override the signatures', async () => {
    await writeFile(join(cwd, 'labels.yaml'), 'F-eval-f01-r1-1: null\nnot-a-label: 3\n')
    await evaluate({ only: ['F01'], control: false, repeat: 1, labels: 'labels.yaml' })
    const report = evalReportSchema.parse(
      JSON.parse(await readFile(join(cwd, 'reports/explore-eval/eval.json'), 'utf8')),
    )
    expect(report.runs[0]?.findings.map((f) => f.matched)).toEqual([null])
  })

  it('refuses bad input before exploring', async () => {
    expect((await evaluate({ only: ['F09'] })).stdout).toContain('카탈로그에 없는 결함: F09')
    expect((await evaluate({ shard: '3/2' })).stdout).toContain('--shard must look like 1/4')
    expect((await evaluate({ repeat: 0 })).stdout).toContain('--repeat must be a positive integer')
    expect(commands).toEqual([])
  })

  it('stops when applying the faults or the environment fails', async () => {
    await writeFile(join(cwd, 'faults.yaml'), CATALOG.replace('node shop.mjs', 'broken shop.mjs'))
    const broken = await evaluate()
    expect(broken.exitCode).toBe(1)
    expect(broken.stdout).toContain(
      "결함 적용 명령이 실패했습니다 (exit 3): broken shop.mjs faults '' 1",
    )

    await writeFile(
      join(cwd, 'faults.yaml'),
      CATALOG.replace('environment: shop', 'environment: prod'),
    )
    const missing = await evaluate()
    expect(missing.exitCode).toBe(1)
    expect(missing.stdout).toContain(
      '환경 "prod" 이(가) qa.config blackbox.environments 에 없습니다',
    )
    expect(missing.stdout).toContain('평가를 중단했습니다.')
  })
})

describe('qa explore eval merge', () => {
  it('combines the shards into one report and rejects duplicates', async () => {
    await evaluate({ shard: '1/2', repeat: 1, out: 'a' })
    await evaluate({ shard: '2/2', repeat: 1, out: 'b' })
    const merged = await exploreEvalMerge({
      cwd,
      faults: 'faults.yaml',
      inputs: ['a/eval.json', 'b/eval.json'],
      out: 'all',
      now,
    })
    expect(merged.exitCode).toBe(0)
    const report = evalReportSchema.parse(
      JSON.parse(await readFile(join(cwd, 'all/eval.json'), 'utf8')),
    )
    expect(report.runs.map((r) => r.scenario).sort()).toEqual(['F01', 'F02', 'F03', 'control'])
    expect(report.faults.map((f) => f.detected)).toEqual([1, 1, 0])

    const twice = await exploreEvalMerge({
      cwd,
      faults: 'faults.yaml',
      inputs: ['a/eval.json', 'a/eval.json'],
    })
    expect(twice).toMatchObject({ exitCode: 1 })
    expect(twice.stdout).toContain('같은 실행이 두 번 있습니다: control#1')
    expect((await exploreEvalMerge({ cwd, faults: 'faults.yaml', inputs: [] })).exitCode).toBe(1)
  })
})

describe('qa explore eval (command line)', () => {
  it('validates the arguments', async () => {
    expect((await run(['explore', 'eval'], cwd)).stdout).toContain('explore eval needs --faults')
    expect(
      (await run(['explore', 'eval', '--faults', 'faults.yaml', '--repeat', 'x'], cwd)).stdout,
    ).toContain('--repeat must be a positive integer (got x)')
    expect(
      (await run(['explore', 'eval', '--faults', 'faults.yaml', '--max-steps', '2.5'], cwd)).stdout,
    ).toContain('--max-steps must be 0 or a positive integer (got 2.5)')
    expect(
      (await run(['explore', 'eval', 'merge', '--faults', 'faults.yaml'], cwd)).stdout,
    ).toContain('explore eval merge needs eval.json files')
    expect(
      (
        await run(
          ['explore', 'eval', '--faults', 'faults.yaml', '--only', 'f09', '--shard', '1/1'],
          cwd,
        )
      ).stdout,
    ).toContain('카탈로그에 없는 결함: F09')
  })
})
