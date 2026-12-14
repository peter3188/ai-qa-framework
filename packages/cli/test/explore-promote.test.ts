import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseIncident } from '@aqf/incidents'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { exploreRun } from '../src/commands/explore.ts'
import {
  explorePromote,
  runIdOf,
  type ExplorePromoteOptions,
} from '../src/commands/explore-promote.ts'
import { run } from '../src/index.ts'
import { BASE, cart, REQ, type Behaviour } from './fake-cart.ts'

let cwd: string
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'aqf-explore-promote-'))
  await mkdir(join(cwd, 'requirements'))
  await mkdir(join(cwd, 'incidents'))
  await writeFile(join(cwd, 'requirements/REQ-900.md'), REQ)
  await writeFile(
    join(cwd, 'qa.config.mjs'),
    `export default ${JSON.stringify({
      blackbox: {
        environments: [
          {
            name: 'cart',
            baseUrl: `${BASE}/`,
            dataPolicy: 'mutable',
            resetCommand: 'reset',
            regressionDir: 'apps/cart/e2e/blackbox',
          },
        ],
      },
    })}\n`,
  )
})
afterEach(() => rm(cwd, { recursive: true, force: true }))

/** A design run of the fake cart; returns its findings. */
async function designRun(behaviour: Behaviour, runId = 'd1') {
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
    now: () => new Date('2026-12-14T00:00:00Z'),
  })
  expect(result.exitCode, result.stdout).toBe(0)
  const findings = JSON.parse(
    await readFile(join(cwd, '.qa/explore', runId, 'findings.json'), 'utf8'),
  ) as { id: string; verdict: string; row?: { id: string } }[]
  return findings
}

const promote = (
  finding: string,
  behaviour: Behaviour,
  extra: Partial<ExplorePromoteOptions> = {},
) => {
  const fake = cart(behaviour)
  return explorePromote({
    cwd,
    finding,
    mode: 'regression',
    driver: fake.driver,
    runner: fake.runner,
    expectTimeoutMs: 0,
    ...extra,
  })
}

describe('runIdOf', () => {
  it('reads the run id out of a finding id', () => {
    expect(runIdOf('F-eval-f08-r1-3')).toBe('eval-f08-r1')
    expect(runIdOf('F-d1-1')).toBe('d1')
    expect(runIdOf('nope')).toBeUndefined()
  })
})

describe('qa explore promote (track B5)', () => {
  it('stores the failing design row in the finding', async () => {
    const [first] = await designRun({ max: 100, persist: true })
    expect(first?.row?.id).toMatch(/^REQ-900:AC1#b\d+$/)
  })

  it('re-confirms a confirmed finding, then writes an open incident and its regression spec', async () => {
    const [first] = await designRun({ max: 100, persist: true })
    await writeFile(join(cwd, 'incidents/INC-2026-004.md'), 'existing')
    const result = await promote(first?.id ?? '', { max: 100, persist: true })
    expect(result.exitCode, result.stdout).toBe(0)
    expect(result.stdout).toContain('재확인: 3/3회 재현')

    const incidentPath = join(cwd, 'incidents/INC-2026-005.md')
    const { incident, issues } = parseIncident(await readFile(incidentPath, 'utf8'), incidentPath)
    expect(issues).toEqual([])
    expect(incident).toMatchObject({
      status: 'open',
      requirements: ['REQ-900'],
      expected: ['"수량은 99 이하여야 합니다" 표시 (출처: REQ-900:AC1)'],
    })

    const spec = await readFile(join(cwd, 'apps/cart/e2e/blackbox/INC-2026-005.spec.ts'), 'utf8')
    expect(spec).toContain('tag: ["@INC-2026-005", "@REQ-900:AC1"]')
    expect(spec).toContain(
      `await page.getByRole("textbox", { name: "Qty", exact: true }).nth(0).fill("100")`,
    )
    expect(spec).toContain(
      'await expect.poll(() => snapshot(page)).toContain("수량은 99 이하여야 합니다")',
    )
  })

  it('refuses a finding that no longer reproduces (fixed since the run, ADR-017)', async () => {
    const [first] = await designRun({ max: 100, persist: true })
    const result = await promote(first?.id ?? '', { max: 99, persist: true })
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('다시 재현되지 않습니다 (LLM 없는 재실행 0/3)')
    expect(existsSync(join(cwd, 'apps/cart/e2e/blackbox'))).toBe(false)
  })

  it('writes an incident Issue Form body instead with --issue', async () => {
    const [first] = await designRun({ max: 100, persist: true })
    const result = await promote(
      first?.id ?? '',
      { max: 100, persist: true },
      {
        mode: 'issue',
        issueFile: 'out/issue.md',
      },
    )
    expect(result.exitCode, result.stdout).toBe(0)
    const body = await readFile(join(cwd, 'out/issue.md'), 'utf8')
    expect(body).toContain('### 관련 요구사항\n\nREQ-900')
    expect(body).toContain('### 기대 동작\n\n- "수량은 99 이하여야 합니다" 표시')
    expect(existsSync(join(cwd, 'incidents/INC-2026-001.md'))).toBe(false)
  })

  it('writes everything into --out when given (a scratch folder in CI)', async () => {
    const [first] = await designRun({ max: 100, persist: true })
    const result = await promote(first?.id ?? '', { max: 100, persist: true }, { out: 'scratch' })
    expect(result.exitCode, result.stdout).toBe(0)
    expect(existsSync(join(cwd, 'scratch/INC-2026-001.md'))).toBe(true)
    expect(existsSync(join(cwd, 'scratch/INC-2026-001.spec.ts'))).toBe(true)
    expect(existsSync(join(cwd, 'incidents/INC-2026-001.md'))).toBe(false)
  })

  it('only promotes confirmed findings and only asks about spec questions', async () => {
    const [first] = await designRun({ max: 100, persist: true })
    const question = await explorePromote({ cwd, finding: first?.id ?? '', mode: 'question' })
    expect(question.exitCode).toBe(1)
    expect(question.stdout).toContain('--question 은 spec-question 결함만 받습니다')
    const unknown = await explorePromote({ cwd, finding: 'F-d1-99', mode: 'regression' })
    expect(unknown.stdout).toContain('F-d1-99 이(가) 실행 d1에 없습니다')
    const noRun = await explorePromote({ cwd, finding: 'F-zz-1', mode: 'regression' })
    expect(noRun.stdout).toContain('실행 기록을 읽지 못했습니다')
  })

  it('is reachable from the command line', async () => {
    const both = await run(
      ['explore', 'promote', '--finding', 'F-d1-1', '--question', 'F-d1-1'],
      cwd,
    )
    expect(both.stdout).toContain('not both')
    const none = await run(['explore', 'promote'], cwd)
    expect(none.stdout).toContain('explore promote needs --finding')
  })
})
