import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  blackboxBudgetsSchema,
  blackboxEnvironmentSchema,
  checkEnvironment,
  explorerCheckpointSchema,
  type ActionOutcome,
  type BrowserAction,
  type BrowserDriver,
  type BrowserEvent,
  type ExplorationStore,
  type JournalEvent,
  type Observation,
  type OracleResult,
  type ResolvedEnvironment,
} from '@aqf/core'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createFileStore,
  explore,
  readJournal,
  renderRunMarkdown,
  requestStop,
  type Judge,
  type Policy,
} from '../src/index.ts'

const BASE = 'http://127.0.0.1:3100'

interface FakeElement {
  role: string
  name: string
  url?: string
  /** Clicking goes here. */
  to?: string
  /** Clicking produces these events. */
  events?: BrowserEvent[]
  /** Clicking makes the driver stop (guard). */
  stop?: string
}

/** A tiny site behind the BrowserDriver interface. */
class FakeSite implements BrowserDriver {
  readonly name = 'fake'
  readonly calls: string[] = []
  path = '/'
  private history: string[] = []
  private pending: BrowserEvent[] = []
  private stopped: string | undefined
  private readonly pages: Record<string, FakeElement[]>
  constructor(pages: Record<string, FakeElement[]>) {
    this.pages = pages
  }

  private elements() {
    return this.pages[this.path] ?? []
  }
  async open() {
    this.calls.push('open')
  }
  async observe(options: { screenshot?: string } = {}): Promise<Observation> {
    if (options.screenshot) this.calls.push(`screenshot ${options.screenshot}`)
    const events = this.pending
    this.pending = []
    return {
      url: `${BASE}${this.path}`,
      title: this.path,
      snapshot: this.elements()
        .map((e) => `- ${e.role} "${e.name}"`)
        .join('\n'),
      elements: this.elements().map((e, i) => ({
        ref: `e${i + 1}`,
        role: e.role,
        name: e.name,
        disabled: false,
        ...(e.url ? { url: e.url } : {}),
      })),
      events,
    }
  }
  async act(action: BrowserAction): Promise<ActionOutcome> {
    if (this.stopped) return { ok: false, durationMs: 0, error: this.stopped, stop: this.stopped }
    this.calls.push(
      `${action.kind} ${'ref' in action ? action.ref : 'path' in action ? action.path : ''}`.trim(),
    )
    if (action.kind === 'click') {
      const element = this.elements()[Number(action.ref.slice(1)) - 1]
      if (!element) return { ok: false, durationMs: 1, error: 'unknown ref' }
      this.pending.push(...(element.events ?? []))
      if (element.stop) this.stopped = element.stop
      if (element.to) {
        this.history.push(this.path)
        this.path = element.to
      }
    } else if (action.kind === 'navigate') {
      this.history.push(this.path)
      this.path = action.path
    } else if (action.kind === 'back') {
      this.path = this.history.pop() ?? this.path
    }
    return { ok: true, durationMs: 1, ...(this.stopped ? { stop: this.stopped } : {}) }
  }
  locatorOf(ref: string) {
    const element = this.elements()[Number(ref.slice(1)) - 1]
    return element ? { role: element.role, name: element.name, nth: 0 } : undefined
  }
  async startTrace() {
    this.calls.push('trace start')
  }
  async stopTrace(path: string) {
    this.calls.push(`trace stop ${path}`)
    return path
  }
  async close() {
    this.calls.push('close')
  }
}

const SITE: Record<string, FakeElement[]> = {
  '/': [
    { role: 'link', name: 'Cart', url: '/cart', to: '/cart' },
    { role: 'link', name: 'External', url: 'https://other.test/' },
    { role: 'button', name: 'Delete all' },
  ],
  '/cart': [
    {
      role: 'button',
      name: 'Continue',
      events: [
        {
          kind: 'response',
          method: 'POST',
          url: `${BASE}/api/order`,
          status: 500,
          resourceType: 'fetch',
        },
      ],
    },
    { role: 'link', name: 'Home', url: '/', to: '/' },
  ],
}

/** 5xx → failure; `env:` responses → environment error. */
const judge: Judge = {
  async check({ after }) {
    const failures: OracleResult[] = after.events.flatMap((e) =>
      e.kind === 'response' && e.status >= 500
        ? [
            {
              oracle: 'http-5xx',
              kind: 'generic' as const,
              passed: false,
              expected: 'no 5xx',
              source: 'generic',
              actual: `${e.method} ${e.url} → ${e.status}`,
              deterministic: true,
              environmentError: e.url.includes('/env'),
            },
          ]
        : [],
    )
    return failures.length > 0
      ? failures
      : [
          {
            oracle: 'http-5xx',
            kind: 'generic',
            passed: true,
            expected: 'no 5xx',
            source: 'generic',
            actual: '-',
            deterministic: true,
            environmentError: false,
          },
        ]
  },
  verdictOf: (r) => (r.passed ? 'pass' : r.environmentError ? 'not-verified' : 'suspected'),
  key: (r, state) => `${r.oracle}|${state}|${r.actual}`,
}

function environment(): ResolvedEnvironment {
  const check = checkEnvironment(
    blackboxEnvironmentSchema.parse({ name: 'local', baseUrl: `${BASE}/` }),
    { denyHostPatterns: [] },
  )
  if (!check.ok) throw new Error(check.reasons.join())
  return check.environment
}

function memoryStore() {
  const events: JournalEvent[] = []
  const checkpoints: unknown[] = []
  const store: ExplorationStore = {
    append: async (e) => {
      events.push(e)
    },
    saveCheckpoint: async (d) => {
      checkpoints.push(d)
    },
    loadCheckpoint: async () => checkpoints.at(-1),
    saveArtifact: async (name) => `artifacts/${name}`,
    saveRun: async () => {},
  }
  return { store, events, checkpoints }
}

/** A clock that moves one second per call. */
function clock() {
  let t = Date.parse('2026-12-13T00:00:00.000Z')
  return () => new Date((t += 1000))
}

const budgets = (input: Record<string, number> = {}) =>
  blackboxBudgetsSchema.parse({ maxWallMinutes: 60, noProgressLimit: 100, ...input })

async function run(site = new FakeSite(SITE), extra: Partial<Parameters<typeof explore>[0]> = {}) {
  const memory = memoryStore()
  const result = await explore({
    runId: 'r1',
    environment: environment(),
    driver: site,
    judge,
    store: memory.store,
    budgets: budgets(),
    candidateOptions: { inputs: ['x'] },
    now: clock(),
    ...extra,
  })
  return { result, site, ...memory }
}

describe('explore (deterministic policy)', () => {
  it('explores every reachable action once and reports the 5xx as a suspected finding', async () => {
    const { result, site, events } = await run()

    expect(result.stopReason).toBe('no-candidates')
    expect(result.policy).toBe('deterministic')
    expect(result.coverage.states).toBe(2)
    expect(result.usage).toMatchObject({ llmCalls: 0, tokens: 0 })
    const clicked = events.flatMap((e) => (e.type === 'act' && e.locator ? [e.locator.name] : []))
    expect(clicked).toEqual(['Cart', 'Continue', 'Home'])
    expect(site.calls[0]).toBe('open')
    expect(site.calls.at(-1)).toBe('close')

    expect(result.findings).toHaveLength(1)
    expect(result.findings[0]).toMatchObject({
      id: 'F-r1-1',
      verdict: 'suspected',
      severity: 'sev3',
      oracle: 'http-5xx',
      actual: `POST ${BASE}/api/order → 500`,
      steps: ['link "Cart" 클릭', 'button "Continue" 클릭'],
      actions: [
        { action: { kind: 'click', ref: 'e1' }, locator: { role: 'link', name: 'Cart', nth: 0 } },
        {
          action: { kind: 'click', ref: 'e1' },
          locator: { role: 'button', name: 'Continue', nth: 0 },
        },
      ],
      reproduction: { attempts: 0, reproduced: 0 },
      url: `${BASE}/cart`,
    })
    expect(result.verdicts.suspected).toBe(1)
    expect(result.verdicts.confirmed).toBe(0)
    expect(result.verdicts.pass).toBeGreaterThan(0)
    expect(result.notVerified).toEqual(
      expect.arrayContaining([
        { reason: 'foreign-link', detail: 'https://other.test/' },
        { reason: 'risky-action', detail: 'button "Delete all"' },
      ]),
    )
    expect(result.verdicts['not-verified']).toBe(result.notVerified.length)

    expect(events[0]).toMatchObject({ type: 'start', runId: 'r1', environment: 'local' })
    expect(events.at(-1)).toMatchObject({ type: 'stop', reason: 'no-candidates' })
    const signatures = events.flatMap((e) => (e.type === 'act' ? [e.signature] : []))
    expect(new Set(signatures).size).toBe(signatures.length) // no action repeated
  })

  it('stops at the step budget', async () => {
    const { result } = await run(undefined, { budgets: budgets({ maxSteps: 2 }) })
    expect(result.stopReason).toBe('max-steps')
    expect(result.usage.steps).toBe(2)
  })

  it('stops at the time budget', async () => {
    const { result } = await run(undefined, { budgets: budgets({ maxWallMinutes: 0.05 }) })
    expect(result.stopReason).toBe('max-wall-time')
  })

  it('stops when nothing new happens', async () => {
    const site = new FakeSite({ '/': [{ role: 'textbox', name: 'q' }] })
    const { result } = await run(site, {
      budgets: budgets({ noProgressLimit: 2 }),
      candidateOptions: { inputs: ['a', '1', ''] },
    })
    expect(result.stopReason).toBe('no-progress')
    expect(result.usage.steps).toBe(2)
  })

  it('stops for safety when the driver says so, and records it', async () => {
    const site = new FakeSite({
      '/': [{ role: 'button', name: 'Go', stop: '허용 목록 밖으로 이동: evil.test' }],
    })
    const { result, events } = await run(site)
    expect(result.stopReason).toBe('safety-stop')
    expect(events.at(-1)).toMatchObject({
      type: 'stop',
      reason: 'safety-stop',
      detail: '허용 목록 밖으로 이동: evil.test',
    })
  })

  it('treats a failing service as not verified and stops after three such errors', async () => {
    const down: BrowserEvent = {
      kind: 'response',
      method: 'GET',
      url: `${BASE}/env`,
      status: 503,
      resourceType: 'document',
    }
    const site = new FakeSite({
      '/': [
        { role: 'button', name: 'A', events: [down] },
        { role: 'button', name: 'B', events: [{ ...down, url: `${BASE}/env2` }] },
        { role: 'button', name: 'C', events: [{ ...down, url: `${BASE}/env3` }] },
        { role: 'button', name: 'D' },
      ],
    })
    const { result } = await run(site)
    expect(result.stopReason).toBe('environment-error')
    expect(result.findings).toEqual([])
    expect(result.notVerified.filter((n) => n.reason === 'environment-error')).toHaveLength(3)
  })

  it('records failed actions as not verified', async () => {
    const site = new FakeSite({ '/': [{ role: 'button', name: 'A' }] })
    site.act = async (action) => {
      site.calls.push(action.kind)
      return action.kind === 'click'
        ? { ok: false, durationMs: 1, error: 'Timeout' }
        : { ok: true, durationMs: 1 }
    }
    const { result } = await run(site)
    expect(result.notVerified).toContainEqual({
      reason: 'action-failed',
      detail: 'button "A" 클릭: Timeout',
    })
  })

  it('returns to a known state that still has untried actions', async () => {
    const site = new FakeSite({
      '/': [
        { role: 'link', name: 'Dead end', to: '/end' },
        { role: 'button', name: 'Second' },
      ],
      '/end': [],
    })
    const { result } = await run(site, { candidateOptions: { inputs: [] } })
    // "Dead end" → /end (only reload/back) … back on / the button is clicked too.
    expect(site.calls).toContain('click e2')
    expect(result.stopReason).toBe('no-candidates')
  })

  it('navigates to a pending state when the current one is exhausted', async () => {
    const site = new FakeSite({
      '/': [
        { role: 'link', name: 'Trap', to: '/trap' },
        { role: 'button', name: 'Later' },
      ],
      '/trap': [],
    })
    // Back never leaves /trap here, so the explorer must navigate.
    const act = site.act.bind(site)
    site.act = async (action) =>
      action.kind === 'back' ? { ok: true, durationMs: 1 } : act(action)
    await run(site, { candidateOptions: { inputs: [] } })
    expect(site.calls).toContain('navigate /')
    expect(site.calls).toContain('click e2')
  })

  it('saves a screenshot per finding and the trace when artifacts are enabled', async () => {
    const { result, site } = await run(undefined, {
      artifactPath: (name) => `/runs/r1/artifacts/${name}`,
    })
    expect(site.calls).toContain('trace start')
    expect(site.calls).toContain('screenshot /runs/r1/artifacts/F-r1-1.png')
    expect(site.calls).toContain('trace stop /runs/r1/artifacts/trace.zip')
    expect(result.findings[0]?.evidence).toMatchObject({
      screenshots: ['artifacts/F-r1-1.png'],
      trace: 'artifacts/trace.zip',
    })
  })

  it('journals the stop and closes the browser when the driver fails', async () => {
    const site = new FakeSite(SITE)
    site.observe = async () => {
      throw new Error('browser crashed')
    }
    const memory = memoryStore()
    await expect(
      explore({
        runId: 'r2',
        environment: environment(),
        driver: site,
        judge,
        store: memory.store,
        budgets: budgets(),
        now: clock(),
      }),
    ).rejects.toThrow('browser crashed')
    expect(site.calls).toEqual(['open', 'close'])
    expect(memory.events.at(-1)).toMatchObject({ type: 'stop', reason: 'stopped-by-user' })
  })
})

describe('finding trail (replay of long paths)', () => {
  /** A chain of 30 pages; the last one has a button that answers 500. */
  const chain = (length: number): Record<string, FakeElement[]> => {
    const pages: Record<string, FakeElement[]> = {}
    for (let i = 0; i < length; i++) {
      const here = i === 0 ? '/' : `/s${i}`
      pages[here] = [{ role: 'link', name: `Next ${i}`, url: `/s${i + 1}`, to: `/s${i + 1}` }]
    }
    pages[`/s${length}`] = [
      {
        role: 'button',
        name: 'Boom',
        events: [
          {
            kind: 'response',
            method: 'POST',
            url: `${BASE}/api/boom`,
            status: 500,
            resourceType: 'fetch',
          },
        ],
      },
    ]
    return pages
  }

  it('keeps the whole path from the start, so a replay from a reset reaches the same page', async () => {
    const { result } = await run(new FakeSite(chain(30)))
    const finding = result.findings.find((f) => f.oracle === 'http-5xx')
    expect(finding?.actions).toHaveLength(31)
    expect(finding?.actions[0]?.locator?.name).toBe('Next 0')
    expect(finding?.steps.at(-1)).toBe('button "Boom" 클릭')
  })

  it('a resumed run starts its trail with the navigation to the saved page', async () => {
    const pages = chain(3)
    const first = await run(new FakeSite(pages), { budgets: budgets({ maxSteps: 2 }) })
    const checkpoint = explorerCheckpointSchema.parse(first.checkpoints.at(-1))
    const second = await run(new FakeSite(pages), { resumeFrom: checkpoint })
    const finding = second.result.findings.find((f) => f.oracle === 'http-5xx')
    expect(finding?.actions[0]?.action).toEqual({ kind: 'navigate', path: '/s2' })
  })
})

describe('explore with a policy, stop and resume (track B4)', () => {
  it('lets the policy pick among the untried candidates and journals its reasons', async () => {
    const picks: string[][] = []
    const policy: Policy = {
      name: 'llm:fake',
      usage: () => ({ llmCalls: picks.length, tokens: picks.length * 10 }),
      async choose({ open }) {
        picks.push(open.map((c) => c.element?.name ?? c.action.kind))
        // Prefer clicks on links named "Home" or "Cart"; else the last candidate.
        const preferred = open.find((c) => c.element?.name === 'Continue') ?? open.at(-1)!
        return { candidate: preferred, by: 'llm', reason: 'try the order button', tokens: 10 }
      },
    }
    const { result, events } = await run(new FakeSite(SITE), { policy })
    expect(result.policy).toBe('llm:fake')
    expect(result.usage).toMatchObject({ llmCalls: picks.length, tokens: picks.length * 10 })
    const decided = events.filter((e) => e.type === 'decide')
    expect(decided.length).toBe(picks.length)
    expect(decided[0]).toMatchObject({ by: 'llm', reason: 'try the order button', tokens: 10 })
    // The policy only ever sees untried candidates.
    expect(picks.every((p) => p.length > 0)).toBe(true)
  })

  it('stops at the next step when a stop was requested', async () => {
    const memory = memoryStore()
    let asked = 0
    const result = await explore({
      runId: 'r1',
      environment: environment(),
      driver: new FakeSite(SITE),
      judge,
      store: { ...memory.store, stopRequested: async () => ++asked > 2 },
      budgets: budgets(),
      candidateOptions: { inputs: ['x'] },
      now: clock(),
    })
    expect(result.stopReason).toBe('stopped-by-user')
    expect(result.usage.steps).toBe(2)
    expect(memory.events.at(-1)).toMatchObject({ type: 'stop', detail: 'qa explore stop' })
  })

  it('resumes from a checkpoint: same tried set, starts on the saved page, counts on', async () => {
    const first = await run(new FakeSite(SITE), { budgets: budgets({ maxSteps: 1 }) })
    const checkpoint = explorerCheckpointSchema.parse(first.checkpoints.at(-1))
    expect(checkpoint.url).toBe(`${BASE}/cart`)
    const site = new FakeSite(SITE)
    const second = await run(site, { resumeFrom: checkpoint })
    expect(site.calls[1]).toBe('navigate /cart')
    const clicked = second.events.flatMap((e) =>
      e.type === 'act' && e.locator ? [e.locator.name] : [],
    )
    expect(clicked).not.toContain('Cart')
    expect(second.result.usage.steps).toBeGreaterThan(checkpoint.step)
    expect(second.events.find((e) => e.type === 'act')).toMatchObject({ step: checkpoint.step + 1 })
  })
})

describe('file store + report', () => {
  let dir: string | undefined
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  it('writes the journal, checkpoint, run.json and a readable report', async () => {
    dir = await mkdtemp(join(tmpdir(), 'aqf-explore-'))
    const store = await createFileStore(join(dir, 'r1'))
    expect(await store.loadCheckpoint()).toBeUndefined()
    const result = await explore({
      runId: 'r1',
      environment: environment(),
      driver: new FakeSite(SITE),
      judge,
      store,
      budgets: budgets(),
      candidateOptions: { inputs: ['x'] },
      now: clock(),
    })
    const journal = await readJournal(store.dir)
    expect(journal[0]?.type).toBe('start')
    expect(journal.at(-1)?.type).toBe('stop')
    expect(await store.loadCheckpoint()).toMatchObject({ step: result.usage.steps })
    expect(JSON.parse(await readFile(join(store.dir, 'run.json'), 'utf8'))).toEqual(result)
    expect(await store.saveArtifact('../../evil name.png', new Uint8Array([1]))).toBe(
      'artifacts/evil_name.png',
    )
    expect(store.artifactPath('a/b.zip')).toBe(join(store.dir, 'artifacts', 'b.zip'))

    const markdown = renderRunMarkdown(result)
    expect(markdown).toContain('## 블랙박스 탐색 r1')
    expect(markdown).toContain('종료: 더 할 행동 없음')
    expect(markdown).toContain('| F-r1-1 | suspected |')
    expect(markdown).toContain('1. link "Cart" 클릭')
    expect(markdown).toContain('- risky-action: button "Delete all"')
    expect(renderRunMarkdown({ ...result, findings: [], notVerified: [] })).toContain(
      '결함 후보 없음',
    )
  })

  it('a STOP file in the run folder asks the run to stop', async () => {
    dir = await mkdtemp(join(tmpdir(), 'aqf-explore-'))
    const store = await createFileStore(join(dir, 'r1'))
    expect(await store.stopRequested?.()).toBe(false)
    await requestStop(store.dir)
    expect(await store.stopRequested?.()).toBe(true)
  })

  it('rethrows unreadable checkpoints', async () => {
    dir = await mkdtemp(join(tmpdir(), 'aqf-explore-'))
    const store = await createFileStore(join(dir, 'r1'))
    await store.saveCheckpoint({ a: 1 })
    expect(await store.loadCheckpoint()).toEqual({ a: 1 })
    const other = await createFileStore(join(dir, 'r2'))
    await mkdir(join(dir, 'r2', 'checkpoint.json'))
    await expect(other.loadCheckpoint()).rejects.toThrow()
  })
})
