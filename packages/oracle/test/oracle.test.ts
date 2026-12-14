import {
  observationSchema,
  type BrowserEvent,
  type OracleInput,
  type OracleResult,
} from '@aqf/core'
import { describe, expect, it } from 'vitest'
import {
  actionTimeoutOracle,
  brokenLinkOracle,
  checkAll,
  consoleErrorOracle,
  findingKey,
  genericOracles,
  rawValueOracle,
  serverErrorOracle,
  uncaughtExceptionOracle,
  verdictOf,
} from '../src/index.ts'

const page = (events: BrowserEvent[] = [], snapshot = '- heading "Cart"') =>
  observationSchema.parse({
    url: 'http://127.0.0.1:3100/cart',
    title: 'Cart',
    snapshot,
    elements: [],
    events,
  })

const input = (after = page(), extra: Partial<OracleInput> = {}): OracleInput => ({
  before: null,
  action: null,
  outcome: null,
  after,
  ...extra,
})

const response = (
  status: number,
  url = 'http://127.0.0.1:3100/api/cart',
  resourceType = 'fetch',
): BrowserEvent => ({
  kind: 'response',
  method: 'GET',
  url,
  status,
  resourceType,
})

describe('generic oracles (docs/blackbox-qa.md §5.2)', () => {
  it('pass with one result each when nothing is wrong', async () => {
    const results = await checkAll(genericOracles(), input(page([response(200)])))
    expect(results.map((r) => [r.oracle, r.passed])).toEqual([
      ['http-5xx', true],
      ['uncaught-exception', true],
      ['console-error', true],
      ['broken-link', true],
      ['raw-value-leak', true],
      ['action-timeout', true],
    ])
    expect(results.every((r) => r.source === 'generic' && r.kind === 'generic')).toBe(true)
    expect(results.every((r) => r.environmentError === false)).toBe(true)
  })

  it('reports every 5xx, and gateway errors of the page itself as an environment error', async () => {
    const results = await serverErrorOracle.check(
      input(
        page([
          response(500),
          response(499),
          response(503, 'http://127.0.0.1:3100/', 'document'),
          response(503),
        ]),
      ),
    )
    expect(results).toEqual([
      expect.objectContaining({
        passed: false,
        actual: 'GET http://127.0.0.1:3100/api/cart → 500',
        environmentError: false,
        deterministic: true,
      }),
      expect.objectContaining({
        actual: 'GET http://127.0.0.1:3100/ → 503',
        environmentError: true,
      }),
      expect.objectContaining({
        actual: 'GET http://127.0.0.1:3100/api/cart → 503',
        environmentError: false,
      }),
    ])
    const [first] = results
    expect(first).toMatchObject({
      oracle: 'http-5xx',
      kind: 'generic',
      expected: 'HTTP 5xx 응답 없음',
      source: 'generic',
    })
  })

  it('reports uncaught exceptions as deterministic and console errors as not', async () => {
    const events: BrowserEvent[] = [
      { kind: 'page-error', message: 'TypeError: x is undefined' },
      { kind: 'console', level: 'error', text: 'boom' },
      { kind: 'console', level: 'warning', text: 'meh' },
    ]
    expect(await uncaughtExceptionOracle.check(input(page(events)))).toEqual([
      expect.objectContaining({
        passed: false,
        actual: 'TypeError: x is undefined',
        deterministic: true,
      }),
    ])
    expect(await consoleErrorOracle.check(input(page(events)))).toEqual([
      expect.objectContaining({ passed: false, actual: 'boom', deterministic: false }),
    ])
  })

  it('leaves HTTP status messages of the browser to the network oracles', async () => {
    // Chromium logs every 4xx/5xx response as a console error. The status is already judged by
    // http-5xx and broken-link; a 400/401 answer to an invalid input is not a defect at all.
    const events: BrowserEvent[] = [
      {
        kind: 'console',
        level: 'error',
        text: 'Failed to load resource: the server responded with a status of 400 (Bad Request)',
      },
      { kind: 'console', level: 'error', text: 'Failed to load resource: net::ERR_FAILED' },
    ]
    expect(await consoleErrorOracle.check(input(page(events)))).toEqual([
      expect.objectContaining({
        passed: false,
        actual: 'Failed to load resource: net::ERR_FAILED',
      }),
    ])
  })

  it('does not count an API answering 404 (fetch, xhr) as a broken link', async () => {
    // "Not found" pages ask the API for a missing item on purpose (REQ-007 AC5, REQ-010 AC4).
    const results = await brokenLinkOracle.check(
      input(
        page([
          response(404, 'http://127.0.0.1:3100/api/products/999', 'fetch'),
          response(404, 'http://127.0.0.1:3100/api/orders/1', 'xhr'),
          response(404, 'http://127.0.0.1:3100/logo.png', 'image'),
        ]),
      ),
    )
    expect(results.map((r) => [r.passed, r.actual])).toEqual([
      [false, 'GET http://127.0.0.1:3100/logo.png → 404 (image)'],
    ])
  })

  it('reports 404s on the same host only', async () => {
    const results = await brokenLinkOracle.check(
      input(
        page([
          response(404, 'http://127.0.0.1:3100/missing', 'document'),
          response(404, 'https://cdn.test/font.woff2', 'font'),
          response(410, 'http://127.0.0.1:3100/gone', 'document'),
        ]),
      ),
    )
    expect(results).toEqual([
      expect.objectContaining({
        passed: false,
        actual: 'GET http://127.0.0.1:3100/missing → 404 (document)',
      }),
    ])
  })

  it('finds raw values that newly appear in the visible text', async () => {
    const after = page(
      [],
      [
        '- heading "Total: NaN원"',
        '- text: "[object Object]"',
        '- textbox "Name": undefined',
        '- paragraph: undefinedness and NaNa are words',
        '- link "x":',
        '  - /url: /undefined',
        '- text: total undefined',
      ].join('\n'),
    )
    const before = page([], '- text: total undefined')
    const results = await rawValueOracle.check(input(after, { before }))
    expect(results.map((r) => r.actual)).toEqual([
      '- heading "Total: NaN원"',
      '- text: "[object Object]"',
    ])
    expect(results.every((r) => r.deterministic && !r.passed)).toBe(true)
    expect(await rawValueOracle.check(input(after))).toHaveLength(3)
  })

  it('treats a timed-out action as a soft failure', async () => {
    const timedOut = {
      ok: false,
      durationMs: 5000,
      error: 'locator.click: Timeout 5000ms exceeded.',
    }
    expect(await actionTimeoutOracle.check(input(page(), { outcome: timedOut }))).toEqual([
      expect.objectContaining({ passed: false, deterministic: false, actual: timedOut.error }),
    ])
    expect(
      (
        await actionTimeoutOracle.check(
          input(page(), { outcome: { ok: false, durationMs: 1, error: 'unknown ref' } }),
        )
      )[0]?.passed,
    ).toBe(true)
    // The target was gone (stale observation): not a hang, so no finding.
    const gone = { ...timedOut, target: { matches: 0, visible: false } }
    expect((await actionTimeoutOracle.check(input(page(), { outcome: gone })))[0]?.passed).toBe(
      true,
    )
    const hidden = { ...timedOut, target: { matches: 1, visible: false } }
    expect((await actionTimeoutOracle.check(input(page(), { outcome: hidden })))[0]?.passed).toBe(
      false,
    )
    expect(
      (await actionTimeoutOracle.check(input(page(), { outcome: { ok: true, durationMs: 1 } })))[0]
        ?.passed,
    ).toBe(true)
  })
})

describe('verdictOf (ADR-025)', () => {
  const failed = (extra: Partial<OracleResult> = {}): OracleResult => ({
    oracle: 'http-5xx',
    kind: 'generic',
    passed: false,
    expected: 'no 5xx',
    source: 'generic',
    actual: 'GET /api → 500',
    deterministic: true,
    environmentError: false,
    ...extra,
  })
  const always = { attempts: 3, reproduced: 3 }

  it('confirms only deterministic, trusted, always-reproduced failures', () => {
    expect(verdictOf(failed(), always)).toBe('confirmed')
    expect(verdictOf(failed({ source: 'REQ-001:AC2' }), always)).toBe('confirmed')
    expect(verdictOf(failed(), { attempts: 3, reproduced: 2 })).toBe('suspected')
    expect(verdictOf(failed(), { attempts: 0, reproduced: 0 })).toBe('suspected')
    expect(verdictOf(failed())).toBe('suspected')
    expect(verdictOf(failed({ deterministic: false }), always)).toBe('suspected')
    expect(verdictOf(failed({ source: 'specs/checkout.md' }), always)).toBe('suspected')
  })

  it('passes passed results and does not blame the feature for environment errors', () => {
    expect(verdictOf(failed({ passed: true }), always)).toBe('pass')
    expect(verdictOf(failed({ environmentError: true }), always)).toBe('not-verified')
  })

  it('groups the same symptom in the same state', () => {
    expect(findingKey(failed({ actual: 'GET /api/1 → 500' }), 's1')).toBe(
      findingKey(failed({ actual: 'GET /api/22 → 500' }), 's1'),
    )
    expect(findingKey(failed(), 's1')).toBe('http-5xx|s1|GET /api → #')
    expect(findingKey(failed(), 's1')).not.toBe(findingKey(failed(), 's2'))
  })
})
