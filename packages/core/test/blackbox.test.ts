import { describe, expect, it } from 'vitest'
import {
  blackboxConfigSchema,
  blackboxEnvironmentSchema,
  browserActionSchema,
  checkEnvironment,
  decideRequest,
  defineQaConfig,
  evalRunSchema,
  explorationRunSchema,
  faultCatalogSchema,
  findingSchema,
  hostMatches,
  hostOf,
  isHostAllowed,
  isRiskyActionName,
  explorerCheckpointSchema,
  journalEventSchema,
  type ResolvedEnvironment,
} from '../src/index.ts'

const env = (input: Record<string, unknown> = {}) =>
  blackboxEnvironmentSchema.parse({ name: 'local', baseUrl: 'http://127.0.0.1:3100', ...input })
const DENY = blackboxConfigSchema.parse({}).denyHostPatterns

function resolved(input: Record<string, unknown> = {}): ResolvedEnvironment {
  const check = checkEnvironment(env(input), { denyHostPatterns: DENY })
  if (!check.ok) throw new Error(check.reasons.join('; '))
  return check.environment
}

describe('blackbox config', () => {
  it('has safe defaults: no environments, read-only, documented budgets', () => {
    const { blackbox } = defineQaConfig()
    expect(blackbox).toEqual({
      environments: [],
      denyHostPatterns: ['*.prod.*', 'prod.*', 'www.*'],
      budgets: {
        maxSteps: 200,
        maxLlmCalls: 100,
        maxTokens: 400_000,
        maxWallMinutes: 30,
        maxRepeatPerSignature: 1,
        noProgressLimit: 25,
        maxReplayAttempts: 3,
      },
      regressionDir: 'e2e/blackbox',
      runsDir: '.qa/explore',
      llm: blackboxConfigSchema.parse({}).llm,
    })
    expect(env()).toMatchObject({
      dataPolicy: 'read-only',
      production: false,
      allowedHosts: [],
      allowMutations: [],
      accounts: [],
    })
  })

  it('rejects duplicate environment names, bad names and non-http base URLs', () => {
    const e = { name: 'a', baseUrl: 'http://localhost:3000' }
    expect(() => blackboxConfigSchema.parse({ environments: [e, e] })).toThrow(
      'environment names must be unique',
    )
    expect(() => env({ name: 'Local Env' })).toThrow('lowercase slug')
    expect(() => env({ baseUrl: 'ftp://example.test' })).toThrow()
    expect(() => env({ baseUrl: 'not a url' })).toThrow()
  })

  it('takes account secrets as environment variable names only', () => {
    expect(
      env({ accounts: [{ role: 'member', user: 'QA_USER', password: 'QA_PASSWORD' }] }).accounts,
    ).toEqual([{ role: 'member', user: 'QA_USER', password: 'QA_PASSWORD' }])
    expect(() => env({ accounts: [{ role: 'm', user: 'QA_USER', password: 'hunter2' }] })).toThrow(
      'environment variable name',
    )
  })

  it('declares a log-in with qa-checks steps for one of the accounts', () => {
    const member = { role: 'member', user: 'QA_USER', password: 'QA_PASSWORD' }
    const login = {
      account: 'member',
      steps: [
        { navigate: '/' },
        { fill: { target: { role: 'textbox', name: '아이디' }, value: '{user}' } },
        { fill: { target: { role: 'textbox', name: '비밀번호' }, value: '{password}' } },
        { click: { role: 'button', name: '로그인' } },
      ],
      successText: '예약 신청',
    }
    expect(env({ accounts: [member], login }).login?.steps).toHaveLength(4)
    expect(() => env({ accounts: [member], login: { ...login, steps: [] } })).toThrow()
    expect(() => env({ accounts: [member], login: { ...login, extra: 1 } })).toThrow()
    expect(checkEnvironment(env({ accounts: [member], login }), { denyHostPatterns: DENY }).ok).toBe(
      true,
    )
    const missing = checkEnvironment(env({ login }), { denyHostPatterns: DENY })
    expect(missing).toEqual({
      ok: false,
      reasons: ['local: login.account "member"이(가) accounts에 없습니다'],
    })
  })

  it('accepts mutation rules only as "METHOD /path"', () => {
    expect(env({ allowMutations: ['POST /api/login'] }).allowMutations).toEqual(['POST /api/login'])
    for (const bad of ['GET /api/x', 'POST api/login', 'post /a', 'POST']) {
      expect(() => env({ allowMutations: [bad] }), bad).toThrow()
    }
  })
})

describe('hostOf / hostMatches', () => {
  it('returns lower-case host:port of http(s) URLs only', () => {
    expect(hostOf('http://LocalHost:3000/a')).toBe('localhost:3000')
    expect(hostOf('https://shop.example.test/')).toBe('shop.example.test')
    expect(hostOf('data:text/plain,x')).toBeNull()
    expect(hostOf('/relative')).toBeNull()
  })

  it('matches * patterns with or without the port', () => {
    expect(hostMatches('api.prod.example.com', '*.prod.*')).toBe(true)
    expect(hostMatches('prod.example.com:8443', 'prod.*')).toBe(true)
    expect(hostMatches('www.example.com', 'www.*')).toBe(true)
    expect(hostMatches('WWW.Example.com', 'www.*')).toBe(true)
    expect(hostMatches('staging.example.com', '*.prod.*')).toBe(false)
    expect(hostMatches('product.test', 'prod.*')).toBe(false)
    expect(hostMatches('localhost:3000', 'localhost:3000')).toBe(true)
    expect(hostMatches('xlocalhost', 'localhost')).toBe(false)
    expect(hostMatches('a+b.test', 'a+b.test')).toBe(true)
    expect(hostMatches('aab.test', 'a+b.test')).toBe(false)
  })
})

describe('checkEnvironment (docs/blackbox-qa.md §9.1)', () => {
  it('allows a local environment and adds the base host to the allowed hosts', () => {
    expect(resolved({ allowedHosts: ['CDN.test'] }).allowedHosts).toEqual([
      '127.0.0.1:3100',
      'cdn.test',
    ])
    expect(resolved({ allowedHosts: ['127.0.0.1:3100'] }).allowedHosts).toEqual(['127.0.0.1:3100'])
  })

  it('refuses production, denied hosts and credentials in the URL, listing every reason', () => {
    const check = checkEnvironment(
      env({
        production: true,
        baseUrl: 'https://user:pw@www.example.com',
        allowedHosts: ['x.prod.y'],
      }),
      { denyHostPatterns: DENY },
    )
    expect(check.ok).toBe(false)
    expect(check.ok ? [] : check.reasons).toEqual([
      'local: production 환경은 탐색하지 않습니다',
      'local: baseUrl에 계정 정보를 넣을 수 없습니다 (accounts 사용)',
      'local: www.example.com 은(는) 거부 목록(www.*)에 있습니다',
      'local: x.prod.y 은(는) 거부 목록(*.prod.*)에 있습니다',
    ])
  })

  it('refuses a password-only URL too', () => {
    const check = checkEnvironment(env({ baseUrl: 'http://:secret@localhost:1' }), {
      denyHostPatterns: [],
    })
    expect(check.ok).toBe(false)
  })

  it('uses the configured deny list', () => {
    expect(checkEnvironment(env(), { denyHostPatterns: ['127.*'] }).ok).toBe(false)
    expect(checkEnvironment(env(), { denyHostPatterns: [] }).ok).toBe(true)
  })
})

describe('isHostAllowed', () => {
  it('allows only the allowed hosts, including the port', () => {
    const e = resolved()
    expect(isHostAllowed(e, 'http://127.0.0.1:3100/cart')).toBe(true)
    expect(isHostAllowed(e, 'http://127.0.0.1:3101/cart')).toBe(false)
    expect(isHostAllowed(e, 'https://evil.test/')).toBe(false)
    expect(isHostAllowed(e, 'about:blank')).toBe(false)
  })
})

describe('decideRequest (docs/blackbox-qa.md §9.2)', () => {
  const req = (method: string, url: string, resourceType = 'fetch') => ({
    method,
    url,
    resourceType,
  })

  it('blocks mutating requests in a read-only environment unless explicitly allowed', () => {
    const e = resolved({ allowMutations: ['POST /api/login', 'PUT /api/cart/*'] })
    expect(decideRequest(e, req('GET', 'http://127.0.0.1:3100/api/items'))).toEqual({ allow: true })
    expect(decideRequest(e, req('post', 'http://127.0.0.1:3100/api/login'))).toEqual({
      allow: true,
    })
    expect(decideRequest(e, req('PUT', 'http://127.0.0.1:3100/api/cart/7'))).toEqual({
      allow: true,
    })
    expect(decideRequest(e, req('POST', 'http://127.0.0.1:3100/api/login/extra'))).toEqual({
      allow: false,
      reason: '읽기 전용 환경의 변경 요청: POST /api/login/extra',
    })
    expect(decideRequest(e, req('PUT', 'http://127.0.0.1:3100/api/login'))).toMatchObject({
      allow: false,
    })
    for (const method of ['DELETE', 'PATCH']) {
      expect(decideRequest(e, req(method, 'http://127.0.0.1:3100/api/cart/7'))).toMatchObject({
        allow: false,
      })
    }
  })

  it('lets a mutable environment change data on its own hosts', () => {
    const e = resolved({ dataPolicy: 'mutable' })
    expect(decideRequest(e, req('DELETE', 'http://127.0.0.1:3100/api/cart/7'))).toEqual({
      allow: true,
    })
  })

  it('lets other hosts serve static GET resources only', () => {
    const e = resolved({ dataPolicy: 'mutable' })
    for (const type of ['image', 'font', 'stylesheet', 'script', 'media']) {
      expect(decideRequest(e, req('GET', 'https://cdn.test/a', type)), type).toEqual({
        allow: true,
      })
    }
    expect(decideRequest(e, req('HEAD', 'https://cdn.test/a', 'image'))).toEqual({ allow: true })
    expect(decideRequest(e, req('GET', 'https://api.test/a', 'fetch'))).toEqual({
      allow: false,
      reason: '허용 목록 밖 호스트: api.test',
    })
    expect(decideRequest(e, req('GET', 'https://other.test/', 'document'))).toMatchObject({
      allow: false,
    })
    expect(decideRequest(e, req('POST', 'https://cdn.test/a', 'image'))).toMatchObject({
      allow: false,
    })
  })

  it('never blocks in-browser URLs', () => {
    expect(decideRequest(resolved(), req('GET', 'data:image/png;base64,AA', 'image'))).toEqual({
      allow: true,
    })
    expect(decideRequest(resolved(), req('POST', 'blob:http://x/1'))).toEqual({ allow: true })
  })
})

describe('isRiskyActionName', () => {
  it('flags irreversible actions in English and Korean', () => {
    for (const name of [
      'Pay now',
      '결제하기',
      '회원 탈퇴',
      'Delete item',
      '주문',
      'Send',
      '삭제',
    ]) {
      expect(isRiskyActionName(name), name).toBe(true)
    }
    for (const name of ['장바구니 보기', 'Search', '수량 변경', 'Next']) {
      expect(isRiskyActionName(name), name).toBe(false)
    }
  })
})

describe('actions, journal and run schemas', () => {
  it('keeps secrets as references and navigation relative', () => {
    expect(
      browserActionSchema.parse({ kind: 'fill', ref: 'e3', value: { secret: 'QA_PASSWORD' } }),
    ).toEqual({ kind: 'fill', ref: 'e3', value: { secret: 'QA_PASSWORD' } })
    expect(() =>
      browserActionSchema.parse({ kind: 'fill', ref: 'e3', value: { secret: 'QA', raw: 'x' } }),
    ).toThrow()
    expect(browserActionSchema.parse({ kind: 'navigate', path: '/cart' })).toEqual({
      kind: 'navigate',
      path: '/cart',
    })
    for (const path of ['https://evil.test/', '//evil.test/', 'cart']) {
      expect(() => browserActionSchema.parse({ kind: 'navigate', path }), path).toThrow()
    }
  })

  it('validates a run summary with a finding', () => {
    const run = explorationRunSchema.parse({
      id: 'run-1',
      environment: 'local',
      baseUrl: 'http://127.0.0.1:3100',
      mode: 'explore',
      policy: 'deterministic',
      startedAt: 't0',
      finishedAt: 't1',
      stopReason: 'no-progress',
      usage: { steps: 3, llmCalls: 0, tokens: 0, wallMs: 10 },
      coverage: { states: 2, transitions: 3 },
      verdicts: { confirmed: 1, suspected: 0, 'spec-question': 0, pass: 2, 'not-verified': 0 },
      findings: [
        {
          id: 'F-run-1-1',
          verdict: 'confirmed',
          title: 'HTTP 500 on /api/cart',
          severity: 'sev2',
          oracle: 'http-5xx',
          expected: 'no 5xx',
          source: 'generic',
          actual: 'GET /api/cart → 500',
          steps: ['/cart 이동'],
          actions: [{ action: { kind: 'navigate', path: '/cart' } }],
          reproduction: { attempts: 3, reproduced: 3 },
          evidence: {},
          url: 'http://127.0.0.1:3100/cart',
        },
      ],
    })
    expect(run.findings[0]?.evidence).toEqual({ screenshots: [], events: [] })
    expect(run.notVerified).toEqual([])
    expect(() => findingSchema.parse({ ...run.findings[0], verdict: 'pass' })).toThrow()
  })

  it('parses journal events', () => {
    expect(
      journalEventSchema.parse({ type: 'stop', at: 't', reason: 'max-steps', detail: '200' }).type,
    ).toBe('stop')
    expect(() => journalEventSchema.parse({ type: 'stop', at: 't', reason: 'bored' })).toThrow()
    const decide = {
      type: 'decide',
      at: 't',
      step: 3,
      by: 'llm',
      signature: 's|click|link|장바구니',
      reason: '장바구니를 아직 보지 않음',
      tokens: 812,
    }
    expect(journalEventSchema.parse(decide)).toEqual(decide)
    expect(() => journalEventSchema.parse({ ...decide, by: 'oracle' })).toThrow()
  })

  it('checkpoints of the explorer default the usage and url of older runs', () => {
    expect(
      explorerCheckpointSchema.parse({ step: 2, states: {}, tried: { a: 1 }, banned: [] }),
    ).toEqual({
      step: 2,
      url: '',
      states: {},
      tried: { a: 1 },
      banned: [],
      usage: { llmCalls: 0, tokens: 0 },
    })
  })

  it('the LLM settings of black-box exploration default to a small local model (§14.1)', () => {
    expect(blackboxConfigSchema.parse({}).llm).toEqual({
      provider: 'testgen',
      model: 'qwen3.5:2b',
      temperature: 0,
      contextLength: 8192,
      timeoutMs: 120_000,
      think: false,
      consultEvery: 4,
      maxCandidates: 24,
    })
  })

  it('a personal-subscription CLI is opt-in, with its own model name', () => {
    expect(
      blackboxConfigSchema.parse({ llm: { provider: 'claude-cli', cliModel: 'opus' } }).llm,
    ).toMatchObject({ provider: 'claude-cli', cliModel: 'opus', model: 'qwen3.5:2b' })
    expect(() => blackboxConfigSchema.parse({ llm: { provider: 'paid-api' } })).toThrow()
  })
})

describe('fault catalog (docs/blackbox-qa.md §10.2)', () => {
  const fault = {
    id: 'F01',
    title: 'detail 500',
    ref: 'REQ-007:AC5',
    kind: 'server-error',
    expected: 'confirmed',
    detect: { oracles: ['http-5xx'], url: '/api/products/3' },
  }
  const catalog = (faults: unknown[], target: Record<string, unknown> = {}) => ({
    version: 1,
    target: { environment: 'shop', apply: "x faults '{faults}' {seed}", ...target },
    faults,
  })

  it('parses with defaults', () => {
    const parsed = faultCatalogSchema.parse(catalog([fault]))
    expect(parsed.target).toEqual({
      environment: 'shop',
      apply: "x faults '{faults}' {seed}",
      allowRisky: false,
      maxSteps: 60,
      requirements: [],
    })
    expect(parsed.faults[0]?.heldOut).toBe(false)
    expect(faultCatalogSchema.parse(catalog([{ ...fault, ref: 'REQ-009' }])).faults[0]?.ref).toBe(
      'REQ-009',
    )
  })

  it('rejects duplicate ids, bad patterns, bad refs and an apply command without {faults}', () => {
    expect(() => faultCatalogSchema.parse(catalog([fault, fault]))).toThrow(
      'fault ids must be unique',
    )
    expect(() =>
      faultCatalogSchema.parse(catalog([{ ...fault, detect: { oracles: ['x'], url: '(' } }])),
    ).toThrow('must be a valid regular expression')
    expect(() =>
      faultCatalogSchema.parse(catalog([{ ...fault, detect: { oracles: [] } }])),
    ).toThrow()
    expect(() => faultCatalogSchema.parse(catalog([{ ...fault, ref: 'REQ-7' }]))).toThrow()
    expect(() => faultCatalogSchema.parse(catalog([{ ...fault, id: 'X1' }]))).toThrow(
      'must look like F01',
    )
    expect(() => faultCatalogSchema.parse(catalog([{ ...fault, expected: 'pass' }]))).toThrow()
    expect(() => faultCatalogSchema.parse(catalog([fault], { apply: 'x {seed}' }))).toThrow()
    expect(() => faultCatalogSchema.parse(catalog([]))).toThrow()
  })

  it('an evaluation run belongs to the control build or a fault', () => {
    const run = {
      repeat: 1,
      runId: 'eval-control-r1',
      stopReason: 'no-progress',
      usage: { steps: 1, llmCalls: 0, tokens: 0, wallMs: 1 },
      coverage: { states: 1, transitions: 1 },
      findings: [],
    }
    expect(evalRunSchema.parse({ ...run, scenario: 'control' }).scenario).toBe('control')
    expect(evalRunSchema.parse({ ...run, scenario: 'F12' }).scenario).toBe('F12')
    expect(() => evalRunSchema.parse({ ...run, scenario: 'other' })).toThrow()
  })
})
