import {
  blackboxBudgetsSchema,
  blackboxEnvironmentSchema,
  checkEnvironment,
  type ActionOutcome,
  type BrowserAction,
  type BrowserDriver,
  type ExplorationStore,
  type Finding,
  type JournalEvent,
  type Observation,
  type OracleResult,
  type ResolvedEnvironment,
} from '@aqf/core'
import { describe, expect, it } from 'vitest'
import { explore, logIn, replayFinding, type Judge } from '../src/index.ts'

const BASE = 'http://127.0.0.1:3100'

/** A login page → a members page. The log-in only works with the env secrets' values. */
class LoginSite implements BrowserDriver {
  readonly name = 'fake'
  readonly calls: string[] = []
  path = '/'
  private values: Record<string, string> = {}
  private secrets: Record<string, string>
  constructor(secrets: Record<string, string>) {
    this.secrets = secrets
  }

  private elements() {
    return this.path === '/'
      ? [
          { role: 'textbox', name: '아이디' },
          { role: 'textbox', name: '비밀번호' },
          { role: 'button', name: '로그인' },
        ]
      : [{ role: 'link', name: '내 정보' }]
  }
  async open() {
    this.calls.push('open')
    this.path = '/'
    this.values = {}
  }
  async observe(): Promise<Observation> {
    const elements = this.elements()
    return {
      url: `${BASE}${this.path}`,
      title: this.path,
      snapshot: [
        ...(this.path === '/' ? ['- heading "로그인"'] : ['- heading "회원 전용"']),
        ...elements.map((e) => `- ${e.role} "${e.name}"`),
      ].join('\n'),
      elements: elements.map((e, i) => ({ ref: `e${i + 1}`, disabled: false, ...e })),
      events: [],
    }
  }
  async act(action: BrowserAction): Promise<ActionOutcome> {
    if (action.kind === 'fill') {
      const value =
        typeof action.value === 'string' ? action.value : (this.secrets[action.value.secret] ?? '')
      // What the driver was given: a secret stays a reference in the call log.
      this.calls.push(
        `fill ${action.ref} ${typeof action.value === 'string' ? action.value : `<${action.value.secret}>`}`,
      )
      this.values[action.ref] = value
    } else if (action.kind === 'click') {
      this.calls.push(`click ${action.ref}`)
      if (this.path === '/' && this.values.e1 === 'tester' && this.values.e2 === 'pass1234') {
        this.path = '/members'
      }
    } else if (action.kind === 'navigate') {
      this.calls.push(`navigate ${action.path}`)
      this.path = action.path
    } else {
      this.calls.push(action.kind)
    }
    return { ok: true, durationMs: 1 }
  }
  locatorOf(ref: string) {
    const element = this.elements()[Number(ref.slice(1)) - 1]
    return element ? { ...element, nth: 0 } : undefined
  }
  async startTrace() {
    this.calls.push('trace start')
  }
  async stopTrace(path: string) {
    return path
  }
  async close() {
    this.calls.push('close')
  }
}

const SECRETS = { QA_USER: 'tester', QA_PASSWORD: 'pass1234' }
const LOGIN = {
  account: 'member',
  steps: [
    { navigate: '/' },
    { fill: { target: { role: 'textbox', name: '아이디' }, value: '{user}' } },
    { fill: { target: { role: 'textbox', name: '비밀번호' }, value: '{password}' } },
    { click: { role: 'button', name: '로그인' } },
  ],
  successText: '회원 전용',
}

function environment(login: unknown = LOGIN): ResolvedEnvironment {
  // `null` = no log-in declared (undefined would take the default).
  const check = checkEnvironment(
    blackboxEnvironmentSchema.parse({
      name: 'local',
      baseUrl: `${BASE}/`,
      accounts: [{ role: 'member', user: 'QA_USER', password: 'QA_PASSWORD' }],
      ...(login === null ? {} : { login }),
    }),
    { denyHostPatterns: [] },
  )
  if (!check.ok) throw new Error(check.reasons.join('; '))
  return check.environment
}

const passingJudge: Judge = {
  check: async () => [],
  verdictOf: () => 'pass',
  key: (r: OracleResult) => r.expected,
}

function memoryStore() {
  const events: JournalEvent[] = []
  const store: ExplorationStore = {
    append: async (e) => {
      events.push(e)
    },
    saveCheckpoint: async () => {},
    loadCheckpoint: async () => undefined,
    saveArtifact: async (name) => `artifacts/${name}`,
    saveRun: async () => {},
  }
  return { store, events }
}

describe('logIn', () => {
  it('fills {user} / {password} as secret references and checks the success text', async () => {
    const site = new LoginSite(SECRETS)
    await site.open()
    const result = await logIn(site, environment())
    expect(result).toEqual({ ok: true, steps: 4 })
    expect(site.path).toBe('/members')
    expect(site.calls).toEqual([
      'open',
      'navigate /',
      'fill e1 <QA_USER>',
      'fill e2 <QA_PASSWORD>',
      'click e3',
    ])
    expect(site.calls.join(' ')).not.toContain('pass1234')
  })

  it('fails when the success text does not show (wrong secret values)', async () => {
    const site = new LoginSite({ QA_USER: 'tester', QA_PASSWORD: 'wrong' })
    await site.open()
    expect(await logIn(site, environment())).toEqual({
      ok: false,
      steps: 4,
      reason: '로그인 후 "회원 전용"이(가) 보이지 않습니다',
    })
  })

  it('fails on a step whose element is missing, and does nothing without login', async () => {
    const site = new LoginSite(SECRETS)
    await site.open()
    const broken = {
      ...LOGIN,
      steps: [{ click: { role: 'button', name: '간편 로그인' } }],
    }
    const result = await logIn(site, environment(broken))
    expect(result.ok).toBe(false)
    expect(result).toMatchObject({ steps: 0 })
    expect(await logIn(site, environment(null))).toEqual({ ok: true, steps: 0 })
  })
})

describe('explore and replay with a log-in', () => {
  it('logs in before the trace and the first observation', async () => {
    const site = new LoginSite(SECRETS)
    const { store } = memoryStore()
    const run = await explore({
      runId: 'r1',
      environment: environment(),
      driver: site,
      judge: passingJudge,
      store,
      budgets: blackboxBudgetsSchema.parse({ maxSteps: 1 }),
      artifactPath: (name) => `/tmp/${name}`,
    })
    // The trace starts after the log-in: it would otherwise record the typed password.
    expect(site.calls.slice(0, 6)).toEqual([
      'open',
      'navigate /',
      'fill e1 <QA_USER>',
      'fill e2 <QA_PASSWORD>',
      'click e3',
      'trace start',
    ])
    expect(run.stopReason).not.toBe('environment-error')
    expect(run.notVerified).toEqual([])
  })

  it('stops with environment-error when the log-in fails', async () => {
    const site = new LoginSite({ QA_USER: 'tester', QA_PASSWORD: 'wrong' })
    const { store, events } = memoryStore()
    const run = await explore({
      runId: 'r2',
      environment: environment(),
      driver: site,
      judge: passingJudge,
      store,
      budgets: blackboxBudgetsSchema.parse({ maxSteps: 5 }),
    })
    expect(run.stopReason).toBe('environment-error')
    expect(run.usage.steps).toBe(0)
    expect(run.notVerified).toEqual([
      { reason: 'environment-error', detail: '로그인 후 "회원 전용"이(가) 보이지 않습니다' },
    ])
    expect(events.at(-1)).toMatchObject({ type: 'stop', reason: 'environment-error' })
  })

  it('a replay logs in first, then plays the recorded actions', async () => {
    const site = new LoginSite(SECRETS)
    const failing: OracleResult = {
      oracle: 'specification',
      kind: 'specification',
      passed: false,
      expected: '내 정보 없음',
      actual: '내 정보 있음',
      source: 'REQ-001:AC1',
      deterministic: true,
      environmentError: false,
    }
    const judge: Judge = {
      // Fails only on the members page: reachable only after the log-in.
      check: async ({ after }) => (after.url.endsWith('/members') ? [failing] : []),
      verdictOf: () => 'confirmed',
      key: (r) => r.expected,
    }
    const finding = {
      oracle: 'specification',
      actual: '내 정보 있음',
      actions: [],
    } as unknown as Finding
    const result = await replayFinding(finding, {
      environment: environment(),
      driver: site,
      judge,
      reset: async () => true,
      attempts: 2,
    })
    expect(result.reproduced).toBe(2)
    expect(site.calls.filter((c) => c === 'click e3')).toHaveLength(2)
  })
})
