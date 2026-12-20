import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  blackboxLlmSchema,
  testgenConfigSchema,
  type ActionOutcome,
  type BrowserAction,
  type BrowserDriver,
  type CommandExec,
  type LlmProvider,
  type LlmRequest,
  type Observation,
} from '@aqf/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { run } from '../src/index.ts'
import { exploreResume, exploreRun, exploreStop } from '../src/commands/explore.ts'
import { exploreEval } from '../src/commands/explore-eval.ts'
import {
  ERROR_GUESSING,
  errorGuessingHints,
  explorationProvider,
  judgmentCriteria,
} from '../src/commands/explore-llm.ts'

const BASE = 'http://127.0.0.1:3100'

/** Two pages: home (links to /a and /b) and the pages themselves (a link home). */
function fakeDriver(calls: string[] = []): BrowserDriver {
  let path = '/'
  const pages: Record<string, { role: string; name: string; to: string }[]> = {
    '/': [
      { role: 'link', name: 'A', to: '/a' },
      { role: 'link', name: 'B', to: '/b' },
    ],
    '/a': [{ role: 'link', name: 'Home', to: '/' }],
    '/b': [{ role: 'link', name: 'Home', to: '/' }],
  }
  const elements = () => pages[path] ?? []
  return {
    name: 'fake',
    open: async () => {
      path = '/'
      calls.push('open')
    },
    observe: async (): Promise<Observation> => ({
      url: `${BASE}${path}`,
      title: path,
      snapshot: elements()
        .map((e) => `- ${e.role} "${e.name}"`)
        .join('\n'),
      elements: elements().map((e, i) => ({
        ref: `e${i + 1}`,
        role: e.role,
        name: e.name,
        disabled: false,
      })),
      events: [],
    }),
    act: async (action: BrowserAction): Promise<ActionOutcome> => {
      calls.push(`${action.kind}${'path' in action ? ` ${action.path}` : ''}`)
      if (action.kind === 'click') {
        const to = elements()[Number(action.ref.slice(1)) - 1]?.to
        if (to) path = to
      } else if (action.kind === 'navigate') path = action.path
      return { ok: true, durationMs: 1 }
    },
    locatorOf: (ref) => {
      const e = elements()[Number(ref.slice(1)) - 1]
      return e ? { role: e.role, name: e.name, nth: 0 } : undefined
    },
    startTrace: async () => {},
    stopTrace: async () => null,
    close: async () => {
      calls.push('close')
    },
  }
}

/** A model that always picks the last offered candidate (or reports a violation). */
function fakeLlm() {
  const requests: LlmRequest[] = []
  const llm: LlmProvider = {
    name: 'fake:m',
    complete: async () => 'unused',
    async completeWithUsage(request) {
      requests.push(request)
      const schema = request.schema as {
        properties: { candidateId?: { enum: string[] }; violations?: unknown }
      }
      const text = schema.properties.candidateId
        ? JSON.stringify({
            candidateId: schema.properties.candidateId.enum.at(-1),
            reason: 'B 먼저',
          })
        : JSON.stringify({ violations: [{ criterion: 'REQ-001:AC2', evidence: '합계가 없음' }] })
      return { text, usage: { input: 50, output: 5, estimated: false } }
    },
  }
  return { llm, requests }
}

let cwd: string
const ENV = { name: 'local', baseUrl: `${BASE}/` }
const config = (blackbox: unknown = { environments: [ENV] }) =>
  writeFile(join(cwd, 'qa.config.mjs'), `export default ${JSON.stringify({ blackbox })}\n`)
const now = () => new Date('2026-12-15T01:02:03.000Z')

const REQ = [
  '---',
  'id: REQ-001',
  'title: 합계',
  'priority: high',
  '---',
  '# 합계',
  '',
  '## 수용 기준',
  '',
  '- AC1: 상품 목록을 보여 준다',
  '- AC2: 합계를 표시한다',
  '',
].join('\n')

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'aqf-explore-llm-'))
  await mkdir(join(cwd, 'requirements'))
  await writeFile(join(cwd, 'requirements', 'REQ-001.md'), REQ)
})
afterEach(() => rm(cwd, { recursive: true, force: true }))

describe('qa explore run --policy llm (track B4)', () => {
  it('lets the local model choose, with the charter and error-guessing hints, and counts usage', async () => {
    await config()
    await writeFile(join(cwd, 'charter.md'), '# 차터\n상품 B 화면을 먼저 확인한다\n')
    const { llm, requests } = fakeLlm()
    const result = await exploreRun({
      cwd,
      env: 'local',
      runId: 'r1',
      maxSteps: 3,
      policy: 'llm',
      charter: 'charter.md',
      llm,
      driver: fakeDriver(),
      now,
    })
    expect(result.exitCode).toBe(0)
    const dir = join(cwd, '.qa/explore/r1')
    const runJson = JSON.parse(await readFile(join(dir, 'run.json'), 'utf8'))
    expect(runJson.policy).toBe('llm:fake:m')
    expect(runJson.usage.llmCalls).toBe(requests.length)
    expect(runJson.usage.tokens).toBe(requests.length * 55)
    expect(requests[0]?.prompt).toContain('상품 B 화면을 먼저 확인한다')
    expect(requests[0]?.prompt).toContain(ERROR_GUESSING[0])
    const journal = await readFile(join(dir, 'journal.ndjson'), 'utf8')
    expect(journal).toContain('"type":"decide"')
    expect(journal).toContain('"reason":"B 먼저"')
    expect(JSON.parse(await readFile(join(dir, 'options.json'), 'utf8'))).toEqual({
      policy: 'llm',
      judge: 'off',
      charter: 'charter.md',
      maxSteps: 3,
    })
  })

  it('refuses a charter that cannot be read', async () => {
    await config()
    const result = await exploreRun({
      cwd,
      env: 'local',
      runId: 'r1',
      policy: 'llm',
      charter: 'missing.md',
      llm: fakeLlm().llm,
      driver: fakeDriver(),
    })
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('차터를 읽지 못했습니다')
  })

  it('--judge all: the judgment oracle reports suspected findings against the criteria', async () => {
    await config()
    const { llm, requests } = fakeLlm()
    const result = await exploreRun({
      cwd,
      env: 'local',
      runId: 'r2',
      maxSteps: 2,
      judge: 'all',
      requirements: ['REQ-001'],
      expectTimeoutMs: 0,
      llm,
      driver: fakeDriver(),
      now,
    })
    // REQ-001 has no ```qa-checks: with the judgment oracle on it is judged, not refused.
    expect(result.exitCode).toBe(0)
    const runJson = JSON.parse(await readFile(join(cwd, '.qa/explore/r2/run.json'), 'utf8'))
    const judged = runJson.findings.filter((f: { oracle: string }) => f.oracle === 'judgment')
    expect(judged.length).toBeGreaterThan(0)
    expect(judged[0]).toMatchObject({
      verdict: 'suspected',
      source: 'REQ-001:AC2',
      actual: '합계가 없음',
    })
    expect(runJson.policy).toBe('deterministic')
    expect(runJson.usage.llmCalls).toBe(requests.length)
    expect(requests[0]?.prompt).toContain('REQ-001:AC1: 상품 목록을 보여 준다')
  })

  it('without --judge, a requirement without qa-checks is still refused', async () => {
    await config()
    const result = await exploreRun({
      cwd,
      env: 'local',
      runId: 'r3',
      requirements: ['REQ-001'],
      driver: fakeDriver(),
    })
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('no ```qa-checks block')
  })
})

describe('explorationProvider (§14.1)', () => {
  const testgen = testgenConfigSchema.parse({})
  const exec: CommandExec = {
    exec: async () => ({ code: 0, stdout: '{}', stderr: '' }),
  }
  const name = (llm: Record<string, unknown>, model?: string) =>
    explorationProvider(testgen, blackboxLlmSchema.parse(llm), model ? { model } : {}, exec).name

  it('defaults to the local runtime of testgen (Ollama)', () => {
    expect(name({})).toBe('ollama:qwen3.5:2b')
    expect(name({}, 'gemma4:e2b')).toBe('ollama:gemma4:e2b')
  })

  it('uses a personal-subscription CLI when configured', () => {
    expect(name({ provider: 'claude-cli' })).toBe('claude-cli:default')
    expect(name({ provider: 'claude-cli', cliModel: 'opus' })).toBe('claude-cli:opus')
    expect(name({ provider: 'codex-cli', cliModel: 'gpt-5.5' })).toBe('codex-cli:gpt-5.5')
  })

  it('picks a CLI per run with --model claude-cli[:model] / codex-cli[:model]', () => {
    expect(name({}, 'claude-cli')).toBe('claude-cli:default')
    expect(name({}, 'claude-cli:sonnet')).toBe('claude-cli:sonnet')
    expect(name({ provider: 'claude-cli' }, 'codex-cli:o4')).toBe('codex-cli:o4')
  })
})

describe('judgment criteria and error-guessing hints', () => {
  it('lists every criterion (all) or the ones no qa-checks row covers (unchecked)', async () => {
    expect(await judgmentCriteria(cwd, ['REQ-001'], 'all')).toEqual([
      { id: 'REQ-001:AC1', text: '상품 목록을 보여 준다' },
      { id: 'REQ-001:AC2', text: '합계를 표시한다' },
    ])
    // No ```qa-checks block: nothing is checked, so every criterion is "unchecked".
    expect(await judgmentCriteria(cwd, ['REQ-001'], 'unchecked')).toHaveLength(2)
    await expect(judgmentCriteria(cwd, ['../x'], 'all')).rejects.toThrow('not a requirement id')
  })

  it('adds the first line of each incident root cause to the error-guessing list', async () => {
    expect(await errorGuessingHints(cwd)).toEqual([...ERROR_GUESSING])
    await mkdir(join(cwd, 'incidents'))
    // Inline fixture: Stryker runs tests in a sandbox without the repository's incidents/.
    const incident = [
      '---',
      'id: INC-2026-001',
      'title: 수량에 소수가 들어감',
      'severity: sev2',
      'status: open',
      'occurredAt: 2026-03-02',
      'requirements:',
      '  - REQ-001',
      '---',
      '',
      '## 증상',
      '',
      '합계가 소수로 보였다.',
      '',
      '## 재현 절차',
      '',
      '1. 수량에 1.5 입력',
      '',
      '## 기대 동작',
      '',
      '- 정수만 허용한다',
      '',
      '## 근본 원인',
      '',
      '수량 검증이 범위(1–99)만 확인하고 정수 검사를 하지 않았다.',
      '둘째 줄은 쓰지 않는다.',
      '',
    ].join('\n')
    await writeFile(join(cwd, 'incidents', 'INC-2026-001.md'), incident)
    await writeFile(join(cwd, 'incidents', 'README.md'), '# not an incident')
    const hints = await errorGuessingHints(cwd)
    expect(hints).toHaveLength(ERROR_GUESSING.length + 1)
    expect(hints.at(-1)).toMatch(/^past incident INC-2026-001: 수량 검증이 범위\(1–99\)만 확인/)
  })
})

describe('qa explore stop / resume (§4.5, §9.5)', () => {
  it('stop drops a STOP file; resume continues from the checkpoint with the saved options', async () => {
    await config()
    expect((await exploreStop({ cwd, runId: 'nope' })).exitCode).toBe(1)
    await exploreRun({ cwd, env: 'local', runId: 'r1', maxSteps: 2, driver: fakeDriver(), now })
    const dir = join(cwd, '.qa/explore/r1')
    const stopped = await exploreStop({ cwd, runId: 'r1' })
    expect(stopped.stdout).toContain('중지를 요청했습니다: r1')
    expect(await readFile(join(dir, 'STOP'), 'utf8')).toMatch(/^\d{4}-/)

    // Resume with a larger budget: edit the saved options as a person would.
    const options = JSON.parse(await readFile(join(dir, 'options.json'), 'utf8'))
    await writeFile(join(dir, 'options.json'), JSON.stringify({ ...options, maxSteps: 4 }))
    const calls: string[] = []
    const resumed = await exploreResume({ cwd, runId: 'r1', driver: fakeDriver(calls), now })
    expect(resumed.exitCode).toBe(0)
    expect(calls[0]).toBe('open')
    const journal = (await readFile(join(dir, 'journal.ndjson'), 'utf8')).trim().split('\n')
    expect(journal.filter((l) => l.includes('"type":"start"'))).toHaveLength(2)
    const runJson = JSON.parse(await readFile(join(dir, 'run.json'), 'utf8'))
    expect(runJson.usage.steps).toBeGreaterThan(2)
    // The STOP of the earlier session does not stop the resumed one.
    expect(runJson.stopReason).not.toBe('stopped-by-user')
  })

  it('cannot resume a run without a checkpoint', async () => {
    await config()
    const result = await exploreResume({ cwd, runId: 'nope' })
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('실행 nope 을(를) 이어서 할 수 없습니다')
  })
})

describe('qa explore eval --policy llm', () => {
  it('records the policy of the runs in eval.json', async () => {
    await config()
    await writeFile(
      join(cwd, 'faults.yaml'),
      [
        'version: 1',
        'target:',
        '  environment: local',
        "  apply: 'true {faults}'",
        '  maxSteps: 2',
        'faults:',
        '  - id: F01',
        '    title: t',
        '    ref: REQ-001:AC1',
        '    kind: server-error',
        '    expected: confirmed',
        '    detect: { oracles: [http-5xx] }',
        '',
      ].join('\n'),
    )
    const { llm } = fakeLlm()
    const result = await exploreEval({
      cwd,
      faults: 'faults.yaml',
      repeat: 1,
      policy: 'llm',
      llm,
      driver: () => fakeDriver(),
      runner: { run: async () => 0, capture: async () => ({ code: 0, output: '' }) },
      now,
    })
    expect(result.exitCode).toBe(0)
    const report = JSON.parse(await readFile(join(cwd, 'reports/explore-eval/eval.json'), 'utf8'))
    expect(report.policy).toBe('llm:fake:m')
    expect(report.metrics.cost.llmCalls).toBeGreaterThan(0)
  })
})

describe('qa explore: arguments', () => {
  it('checks --policy, --judge and the run id of stop/resume', async () => {
    expect(
      (await run(['explore', 'run', '--env', 'x', '--policy', 'smart'], cwd)).stdout,
    ).toContain('--policy must be deterministic or llm (got smart)')
    expect((await run(['explore', 'run', '--env', 'x', '--judge', 'maybe'], cwd)).stdout).toContain(
      '--judge must be off, unchecked or all (got maybe)',
    )
    expect((await run(['explore', 'resume'], cwd)).stdout).toContain(
      'explore resume needs a run id',
    )
    expect((await run(['explore', 'stop'], cwd)).stdout).toContain('explore stop needs a run id')
  })
})
