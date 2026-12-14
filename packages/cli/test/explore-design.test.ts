import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { run } from '../src/index.ts'
import { exploreRun, loadRequirementSpecs } from '../src/commands/explore.ts'
import { BASE, cart, REQ, type Behaviour } from './fake-cart.ts'

let cwd: string
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'aqf-explore-design-'))
  await mkdir(join(cwd, 'requirements'))
  await writeFile(join(cwd, 'requirements/REQ-900.md'), REQ)
  await writeFile(
    join(cwd, 'qa.config.mjs'),
    `export default ${JSON.stringify({
      blackbox: {
        environments: [
          { name: 'cart', baseUrl: `${BASE}/`, dataPolicy: 'mutable', resetCommand: 'reset' },
        ],
      },
    })}\n`,
  )
})
afterEach(() => rm(cwd, { recursive: true, force: true }))

const design = async (behaviour: Behaviour, runId = 'd1') => {
  const fake = cart(behaviour)
  const result = await exploreRun({
    cwd,
    env: 'cart',
    runId,
    maxSteps: 0,
    requirements: ['REQ-900'],
    driver: fake.driver,
    expectTimeoutMs: 0,
    runner: fake.runner,
  })
  const dir = join(cwd, '.qa/explore', runId)
  const read = async (file: string) => JSON.parse(await readFile(join(dir, file), 'utf8'))
  return { result, dir, read, calls: fake.calls }
}

describe('qa explore run --req (design mode, track B3)', () => {
  it('passes every row of a correct cart and writes design.md and results.json', async () => {
    const { result, dir, read } = await design({ max: 99, persist: true })
    expect(result.exitCode, result.stdout).toBe(0)
    const runJson = await read('run.json')
    expect(runJson).toMatchObject({ mode: 'design', findings: [] })
    // 2 below + 5 valid + 2 above + 3 invalid boundary rows, and the scenario that cannot run.
    expect(runJson.coverage.designRows).toBe(13)
    expect(runJson.notVerified).toEqual([
      {
        reason: 'design-row-blocked',
        detail: 'REQ-900:AC1#s2: 요소를 찾지 못함: button "Missing" 클릭',
      },
    ])
    const designMd = await readFile(join(dir, 'design.md'), 'utf8')
    expect(designMd).toContain(
      '| REQ-900:AC1#b8 | REQ-900:AC1 | boundary-value | 수량 — max+1 | "100" |',
    )
    const results = await read('results.json')
    expect(results.results.summary).toMatchObject({ tests: 13, passed: 12, failed: 0, skipped: 1 })
    expect(results.results.tests[0].name).toBe('[REQ-900:AC1] (explore) 수량 — min-1 — 입력 "0"')
  })

  it('confirms a boundary defect that every replay reproduces, with steps and the source AC', async () => {
    const { read } = await design({ max: 100, persist: true })
    const findings = await read('findings.json')
    expect(findings.map((f: { verdict: string; oracle: string }) => [f.verdict, f.oracle])).toEqual(
      [
        ['confirmed', 'specification'],
        ['confirmed', 'specification'],
      ],
    )
    expect(findings[0]).toMatchObject({
      refs: ['REQ-900:AC1'],
      source: 'REQ-900:AC1',
      expected: '"수량은 99 이하여야 합니다" 표시',
      url: `${BASE}/cart`,
      reproduction: { attempts: 3, reproduced: 3 },
    })
    expect(findings[0].steps).toContain('textbox "Qty" 에 "100" 입력')
    expect(findings[1].expected).toBe('/(\\d+)개/ 그대로 ("1")')
    const results = await read('results.json')
    expect(results.results.summary).toMatchObject({ failed: 1 })
  })

  it('finds a lost change with the consistency oracle (reload)', async () => {
    const { read } = await design({ max: 99, persist: false })
    const findings = await read('findings.json')
    expect(new Set(findings.map((f: { oracle: string }) => f.oracle))).toEqual(
      new Set(['consistency']),
    )
    expect(findings.every((f: { verdict: string }) => f.verdict === 'confirmed')).toBe(true)
  })

  it('keeps an intermittent defect suspected (not every replay reproduces it)', async () => {
    const { read } = await design({ max: 99, persist: true, flaky: true })
    const findings = await read('findings.json')
    for (const f of findings) {
      expect(f.verdict).toBe('suspected')
      expect(f.reproduction.reproduced).toBeLessThan(f.reproduction.attempts)
    }
  })
})

describe('loadRequirementSpecs', () => {
  it('reads the qa-checks of the repository requirements', async () => {
    // Walk up to the repository (the Stryker sandbox lives below packages/cli).
    let root = import.meta.dirname
    while (!existsSync(join(root, 'requirements/REQ-006.md')) && root !== dirname(root)) {
      root = dirname(root)
    }
    const specs = await loadRequirementSpecs(root, [
      'REQ-006',
      'REQ-007',
      'REQ-008',
      'REQ-009',
      'REQ-010',
    ])
    expect(specs.map((s) => s.requirement)).toEqual([
      'REQ-006',
      'REQ-007',
      'REQ-008',
      'REQ-009',
      'REQ-010',
    ])
    expect(specs.every((s) => s.checks.checks.length > 0)).toBe(true)
  })

  it('explains missing or broken hints', async () => {
    await writeFile(join(cwd, 'requirements/REQ-901.md'), '---\nid: REQ-901\n---\n')
    await expect(loadRequirementSpecs(cwd, ['REQ-901'])).rejects.toThrow(
      'REQ-901: no ```qa-checks block',
    )
    await writeFile(join(cwd, 'requirements/REQ-902.md'), '```qa-checks\nversion: 2\n```\n')
    await expect(loadRequirementSpecs(cwd, ['REQ-902'])).rejects.toThrow(
      'REQ-902: invalid qa-checks',
    )
    await expect(loadRequirementSpecs(cwd, ['../x'])).rejects.toThrow('not a requirement id')
  })

  it('refuses to start when a requirement has no hints', async () => {
    await writeFile(join(cwd, 'requirements/REQ-901.md'), '---\nid: REQ-901\n---\n')
    const result = await run(
      ['explore', 'run', '--env', 'cart', '--req', 'req-901', '--max-steps', '0'],
      cwd,
    )
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('REQ-901: no ```qa-checks block')
  })
})
