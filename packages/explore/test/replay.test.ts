import type {
  ActionOutcome,
  BrowserAction,
  BrowserDriver,
  Finding,
  Observation,
  OracleResult,
  ResolvedEnvironment,
} from '@aqf/core'
import { describe, expect, it } from 'vitest'
import {
  minimizeFinding,
  refOf,
  replayFinding,
  retarget,
  sameFailure,
  type Judge,
} from '../src/index.ts'

const page = (names: string[]): Observation => ({
  url: 'http://x/',
  title: 'x',
  snapshot: '',
  elements: names.map((name, i) => ({ ref: `e${i + 1}`, role: 'button', name, disabled: false })),
  events: [],
})

describe('retarget (stale refs → stored locators)', () => {
  it('finds the element by role, accessible name and position', () => {
    const now = page(['Other', 'Buy', 'Buy'])
    expect(refOf(now, { role: 'button', name: 'Buy', nth: 1 })).toBe('e3')
    expect(refOf(now, { role: 'link', name: 'Buy', nth: 0 })).toBeUndefined()
    expect(
      retarget(
        { action: { kind: 'click', ref: 'e9' }, locator: { role: 'button', name: 'Buy', nth: 0 } },
        now,
      ),
    ).toEqual({
      kind: 'click',
      ref: 'e2',
    })
    expect(retarget({ action: { kind: 'click', ref: 'e1' } }, now)).toBeUndefined()
    expect(retarget({ action: { kind: 'navigate', path: '/a' } }, now)).toEqual({
      kind: 'navigate',
      path: '/a',
    })
  })
})

describe('sameFailure', () => {
  const result = (oracle: string, actual: string, passed = false): OracleResult => ({
    oracle,
    kind: 'generic',
    passed,
    expected: '',
    source: 'generic',
    actual,
    deterministic: true,
    environmentError: false,
  })

  it('compares the oracle and the symptom without numbers', () => {
    const finding = { oracle: 'http-5xx', actual: 'GET /api/item/3 → 500' }
    expect(sameFailure(finding, [result('http-5xx', 'GET /api/item/4 → 500')])).toBe(true)
    expect(sameFailure(finding, [result('http-5xx', 'GET /api/other → 500')])).toBe(false)
    expect(sameFailure(finding, [result('broken-link', 'GET /api/item/3 → 500')])).toBe(false)
    expect(sameFailure(finding, [result('http-5xx', 'GET /api/item/3 → 500', true)])).toBe(false)
  })
})

/** "Next" moves through pages 1…3; page 3 is broken on the attempts listed in `brokenOn`. */
function site(brokenOn: (attempt: number) => boolean) {
  let at = 1
  let attempt = 0
  const calls: string[] = []
  const driver: BrowserDriver = {
    name: 'fake',
    open: async () => {
      attempt++
      at = 1
      calls.push('open')
    },
    observe: async () => ({ ...page(['Next']), url: `http://x/${at}`, snapshot: `page ${at}` }),
    act: async (action: BrowserAction): Promise<ActionOutcome> => {
      calls.push(action.kind)
      if (action.kind === 'click') at++
      return { ok: true, durationMs: 1 }
    },
    locatorOf: () => undefined,
    startTrace: async () => {},
    stopTrace: async () => null,
    close: async () => {
      calls.push('close')
    },
  }
  const judge: Judge = {
    check: async ({ after }) =>
      after.url.endsWith('/3') && brokenOn(attempt)
        ? [
            {
              oracle: 'raw-value-leak',
              kind: 'generic',
              passed: false,
              expected: '',
              source: 'generic',
              actual: 'NaN',
              deterministic: true,
              environmentError: false,
            },
          ]
        : [],
    verdictOf: () => 'suspected',
    key: () => 'k',
  }
  return { driver, judge, calls }
}

const ENV = { name: 'x', baseUrl: 'http://x/' } as ResolvedEnvironment
const next = {
  action: { kind: 'click' as const, ref: 'e1' },
  locator: { role: 'button', name: 'Next', nth: 0 },
}
const finding = (actions: Finding['actions']): Finding => ({
  id: 'F-r-1',
  verdict: 'suspected',
  title: 't',
  severity: 'sev3',
  refs: [],
  oracle: 'raw-value-leak',
  expected: '',
  source: 'generic',
  actual: 'NaN',
  steps: actions.map(() => 'Next 클릭'),
  actions,
  reproduction: { attempts: 0, reproduced: 0 },
  evidence: { screenshots: [], events: [] },
  url: 'http://x/3',
})

describe('replayFinding', () => {
  it('reproduces a deterministic failure on every attempt, each on reset data', async () => {
    const { driver, judge, calls } = site(() => true)
    let resets = 0
    const result = await replayFinding(finding([next, next]), {
      environment: ENV,
      driver,
      judge,
      reset: async () => ++resets > 0,
      attempts: 3,
    })
    expect(result).toEqual({ attempts: 3, reproduced: 3, steps: 6 })
    expect(resets).toBe(3)
    expect(calls.filter((c) => c === 'open')).toHaveLength(3)
    expect(calls.filter((c) => c === 'close')).toHaveLength(3)
  })

  it('counts an intermittent failure only when it comes back', async () => {
    const { driver, judge } = site((attempt) => attempt % 2 === 1)
    const result = await replayFinding(finding([next, next]), {
      environment: ENV,
      driver,
      judge,
      reset: async () => true,
      attempts: 3,
    })
    expect(result.reproduced).toBe(2)
  })

  it('does not reproduce when the data cannot be reset', async () => {
    const { driver, judge, calls } = site(() => true)
    const result = await replayFinding(finding([next, next]), {
      environment: ENV,
      driver,
      judge,
      reset: async () => false,
      attempts: 2,
    })
    expect(result).toEqual({ attempts: 2, reproduced: 0, steps: 0 })
    expect(calls).toEqual([])
  })
})

describe('minimizeFinding', () => {
  it('cuts actions from the front while the failure still reproduces', async () => {
    const { driver, judge } = site(() => true)
    const nav = { action: { kind: 'navigate' as const, path: '/1' } }
    const options = { environment: ENV, driver, judge, reset: async () => true, attempts: 1 }
    const minimized = await minimizeFinding(finding([nav, nav, next, next]), options)
    // Both "Next" clicks are needed to reach page 3; the navigations are not.
    expect(minimized.actions).toEqual([next, next])
  })
})
