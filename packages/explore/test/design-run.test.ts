import {
  requirementChecksSchema,
  type ActionOutcome,
  type BrowserAction,
  type BrowserDriver,
  type Observation,
  type OracleResult,
  type ResolvedEnvironment,
  type SpecExpectation,
} from '@aqf/core'
import { describe, expect, it } from 'vitest'
import { designTestRun, runDesign, type DesignJudge, type RowResult } from '../src/index.ts'

/**
 * A form at /form: "Name" field, "Save" button. Saving shows "saved: <name>" unless the name is
 * empty or longer than `maxLength`; a broken form also accepts those. `brokenOn` decides per
 * execution (opens) whether the defect shows.
 */
function form(options: {
  maxLength: number
  brokenOn: (open: number) => boolean
  constraints?: boolean
  /** The message shows only on the n-th observation after Save (a page still rendering). */
  renderAfter?: number
}) {
  let pending = 0
  let opens = 0
  let path = '/'
  let draft = ''
  let shown = ''
  const calls: string[] = []
  const elements = () =>
    path === '/form'
      ? [
          { ref: 'e1', role: 'textbox', name: 'Name', disabled: false, value: draft },
          { ref: 'e2', role: 'button', name: 'Save', disabled: false },
        ]
      : [{ ref: 'e1', role: 'link', name: 'Form', disabled: false, url: '/form' }]
  const driver: BrowserDriver = {
    name: 'fake-form',
    open: async () => {
      opens++
      path = '/'
      draft = ''
      shown = ''
      pending = 0
      calls.push('open')
    },
    observe: async (o = {}): Promise<Observation> => {
      if (o.screenshot) calls.push(`screenshot ${o.screenshot}`)
      if (pending > 0) pending--
      const message = pending > 0 ? '' : shown
      return {
        url: `http://f${path}`,
        title: path,
        snapshot: [...elements().map((e) => `- ${e.role} "${e.name}"`), `- text: ${message}`].join(
          '\n',
        ),
        elements: elements(),
        events: [],
      }
    },
    act: async (action: BrowserAction): Promise<ActionOutcome> => {
      calls.push(action.kind)
      if (action.kind === 'navigate') path = action.path
      if (action.kind === 'click' && path === '/' && action.ref === 'e1') path = '/form'
      else if (action.kind === 'fill') draft = typeof action.value === 'string' ? action.value : ''
      else if (action.kind === 'click' && path === '/form') {
        const ok = draft !== '' && draft.length <= options.maxLength
        shown = ok || options.brokenOn(opens) ? `saved: ${draft}` : 'error'
        pending = options.renderAfter ?? 0
      }
      return { ok: true, durationMs: 1 }
    },
    locatorOf: () => undefined,
    ...(options.constraints
      ? {
          constraintsOf: async (ref: string) =>
            ref === 'e1' && path === '/form' ? { required: true, maxLength: 3 } : undefined,
        }
      : {}),
    startTrace: async () => {},
    stopTrace: async () => null,
    close: async () => {
      calls.push('close')
    },
  }
  return { driver, calls, opens: () => opens }
}

/** textVisible / textHidden only: enough to drive the runner without @aqf/oracle. */
const judge: DesignJudge = {
  check: async () => [],
  key: () => 'k',
  verdictOf: (result, reproduction) =>
    result.passed
      ? 'pass'
      : result.oracle === 'spec-question'
        ? 'spec-question'
        : reproduction &&
            reproduction.attempts > 0 &&
            reproduction.reproduced === reproduction.attempts
          ? 'confirmed'
          : 'suspected',
  expect: (expectations: readonly SpecExpectation[], ctx) =>
    expectations.map((e): OracleResult => {
      const text = 'textVisible' in e ? e.textVisible : 'textHidden' in e ? e.textHidden : ''
      const shown = ctx.after.snapshot.includes(text.replace('{value}', ctx.vars.value ?? ''))
      return {
        oracle: ctx.kind,
        kind: ctx.kind,
        passed: 'textVisible' in e ? shown : !shown,
        expected: `${Object.keys(e)[0]} ${text}`,
        source: ctx.source,
        actual: ctx.after.snapshot.split('\n').at(-1) ?? '',
        deterministic: true,
        environmentError: false,
      }
    }),
  unspecified: (acceptedIf, title, ctx) => {
    const accepted = judge
      .expect(acceptedIf, { ...ctx, kind: 'specification' })
      .every((r) => r.passed)
    return {
      oracle: 'spec-question',
      kind: 'specification',
      passed: !accepted,
      expected: title,
      source: ctx.source,
      actual: accepted ? 'accepted' : 'rejected',
      deterministic: true,
      environmentError: false,
    }
  },
}

const ENV = { name: 'f', baseUrl: 'http://f/' } as ResolvedEnvironment

const SPEC = requirementChecksSchema.parse({
  version: 1,
  checks: [
    {
      ac: 'AC1',
      technique: 'boundary-value',
      title: '이름 길이',
      setup: [{ navigate: '/' }, { click: { role: 'link', name: 'Form' } }],
      field: { role: 'textbox', name: 'Name' },
      domain: { kind: 'length', min: 1, max: 3 },
      submit: [{ click: { role: 'button', name: 'Save' } }],
      expect: {
        valid: [{ textVisible: 'saved: {value}' }],
        below: [{ textVisible: 'error' }],
        above: [{ textVisible: 'error' }],
      },
    },
    {
      ac: 'AC2',
      technique: 'equivalence-partitioning',
      title: '공백 이름',
      setup: [{ navigate: '/form' }],
      act: [
        { fill: { target: { role: 'textbox', name: 'Name' }, value: ' ' } },
        { click: { role: 'button', name: 'Save' } },
      ],
      unspecified: { acceptedIf: [{ textVisible: 'saved' }] },
    },
  ],
})

const run = (
  driver: BrowserDriver,
  extra: { reset?: () => Promise<boolean>; spec?: typeof SPEC; expectTimeoutMs?: number } = {},
) =>
  runDesign({
    expectTimeoutMs: extra.expectTimeoutMs ?? 0,
    expectIntervalMs: 1,
    environment: ENV,
    driver,
    judge,
    specs: [{ requirement: 'REQ-950', checks: extra.spec ?? SPEC }],
    reset: extra.reset ?? (async () => true),
    replayAttempts: 2,
    runId: 'r',
    firstFindingNumber: 5,
    artifactPath: (name) => `/tmp/${name}`,
  })

const statuses = (rows: RowResult[]) => rows.map((r) => [r.row.vars.value ?? r.row.title, r.status])

describe('runDesign', () => {
  it('re-checks failing expectations on fresh observations (a page that renders late)', async () => {
    const late = form({ maxLength: 3, brokenOn: () => false, renderAfter: 3 })
    const patient = await run(late.driver, { expectTimeoutMs: 1_000 })
    expect(patient.rows.filter((r) => r.status === 'confirmed')).toEqual([])
    // Judged on the first frame, the same late page looks broken.
    const hasty = await run(form({ maxLength: 3, brokenOn: () => false, renderAfter: 3 }).driver)
    expect(hasty.rows.filter((r) => r.status === 'confirmed').length).toBeGreaterThan(0)
  })

  it('passes a correct form and asks about the blank name it accepts (unspecified)', async () => {
    const { driver, calls } = form({ maxLength: 3, brokenOn: () => false })
    const result = await run(driver)
    expect(statuses(result.rows)).toEqual([
      ['', 'pass'],
      ['a', 'pass'],
      ['aa', 'pass'],
      ['aaa', 'pass'],
      ['aaaa', 'pass'],
      ['공백 이름', 'spec-question'],
    ])
    // The requirement says nothing about blank names: accepting one is a question, not a defect.
    expect(result.findings.map((f) => [f.id, f.verdict, f.oracle])).toEqual([
      ['F-r-5', 'spec-question', 'spec-question'],
    ])
    expect(calls.filter((c) => c === 'open')).toHaveLength(
      calls.filter((c) => c === 'close').length,
    )
    expect(result.steps).toBeGreaterThan(0)
  })

  it('confirms a defect every replay reproduces and keeps the minimized steps', async () => {
    const { driver, calls } = form({ maxLength: 4, brokenOn: () => false })
    const result = await run(driver, {
      spec: { ...SPEC, checks: [SPEC.checks[0] as (typeof SPEC.checks)[number]] },
    })
    const finding = result.findings[0]
    expect(finding).toMatchObject({
      verdict: 'confirmed',
      refs: ['REQ-950:AC1'],
      oracle: 'specification',
      expected: 'textVisible error',
      actual: '- text: saved: aaaa',
      reproduction: { attempts: 2, reproduced: 2 },
      url: 'http://f/form',
      evidence: { screenshots: ['artifacts/r-REQ-950_AC1_b5.png'] },
    })
    // "navigate /" is not needed to fail (the link is on the first page anyway).
    expect(finding?.steps).toEqual([
      'link "Form" 클릭',
      'textbox "Name" 에 "aaaa" 입력',
      'button "Save" 클릭',
    ])
    expect(calls).toContain('screenshot /tmp/r-REQ-950_AC1_b5.png')
    expect(statuses(result.rows).at(-1)).toEqual(['aaaa', 'confirmed'])
  })

  it('keeps an intermittent defect suspected', async () => {
    const { driver } = form({ maxLength: 3, brokenOn: (open) => open % 2 === 0 })
    const result = await run(driver, {
      spec: { ...SPEC, checks: [SPEC.checks[0] as (typeof SPEC.checks)[number]] },
    })
    for (const f of result.findings) {
      expect(f.verdict).toBe('suspected')
      expect(f.reproduction.reproduced).toBeLessThan(2)
    }
  })

  it('reports rows it could not run as not verified', async () => {
    const { driver, calls } = form({ maxLength: 3, brokenOn: () => false })
    const result = await run(driver, { reset: async () => false })
    expect(result.rows.every((r) => r.status === 'not-verified')).toBe(true)
    expect(result.notVerified[0]).toEqual({
      reason: 'design-row-blocked',
      detail: 'REQ-950:AC1#b1: 테스트 데이터 초기화 실패',
    })
    expect(calls).toEqual([])
  })

  it('reads html constraints for html domains', async () => {
    const { driver } = form({ maxLength: 3, brokenOn: () => false, constraints: true })
    const html = requirementChecksSchema.parse({
      version: 1,
      checks: [{ ...SPEC.checks[0], domain: { kind: 'html' } }],
    })
    const result = await run(driver, { spec: html })
    expect(statuses(result.rows)).toEqual([
      ['', 'pass'],
      ['a', 'pass'],
      ['aa', 'pass'],
      ['aaa', 'pass'],
      ['aaaa', 'pass'],
    ])
  })
})

describe('designTestRun', () => {
  it('maps row results to a normalized test run', async () => {
    const { driver } = form({ maxLength: 4, brokenOn: () => false })
    const result = await run(driver)
    const tests = designTestRun(result.rows, 1, 2).results
    expect(tests.summary).toMatchObject({
      tests: 6,
      passed: 4,
      failed: 1,
      skipped: 0,
      other: 1,
      start: 1,
      stop: 2,
    })
    expect(tests.tests[0]).toMatchObject({
      name: '[REQ-950:AC1] (explore) 이름 길이 — 길이 0 — 입력 ""',
      status: 'passed',
      suite: ['explore', 'REQ-950'],
    })
  })
})
