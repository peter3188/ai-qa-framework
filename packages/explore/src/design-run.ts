import {
  matchingElements,
  substitute,
  type ActionOutcome,
  type BrowserAction,
  type BrowserDriver,
  type DesignRow,
  type FieldConstraints,
  type Finding,
  type Locator,
  type Observation,
  type OracleResult,
  type RequirementChecks,
  type ResolvedEnvironment,
  type SpecExpectation,
  type SpecStep,
  type SpecTarget,
  type TestCase,
  type TestRunResult,
  type Verdict,
} from '@aqf/core'
import { describeStep, expandChecks } from './design.ts'
import type { Judge } from './explorer.ts'
import { routePattern } from './state.ts'

/*
 * Design mode, part 2 (docs/blackbox-qa.md §4.2, §5.3, §7, track B3): every design row runs in a
 * fresh browser context on freshly reset data, finds its elements in the live page by role and
 * name, and is judged by the specification / consistency oracles. A failing row is replayed
 * without any LLM; only a deterministic failure that reproduces every time is `confirmed`
 * (ADR-025). Confirmed rows are minimized (fewer setup steps that still fail).
 */

export interface ExpectationJudgeContext {
  before: Observation | null
  after: Observation
  vars: Readonly<Record<string, string>>
  source: string
  kind: 'specification' | 'consistency'
}

/** The oracles of @aqf/oracle for design rows, injected by the caller (explore ≠ oracle). */
export interface DesignJudge extends Judge {
  expect(expectations: readonly SpecExpectation[], ctx: ExpectationJudgeContext): OracleResult[]
  unspecified(
    acceptedIf: readonly SpecExpectation[],
    title: string,
    ctx: Omit<ExpectationJudgeContext, 'kind'>,
  ): OracleResult
  verdictOf(result: OracleResult, reproduction?: { attempts: number; reproduced: number }): Verdict
}

export interface RequirementSpec {
  requirement: string
  checks: RequirementChecks
}

export interface DesignRunOptions {
  environment: ResolvedEnvironment
  driver: BrowserDriver
  judge: DesignJudge
  specs: readonly RequirementSpec[]
  /** Restores the test data before every row and replay; false = could not reset. */
  reset: () => Promise<boolean>
  /** Replays of a failing row (budgets.maxReplayAttempts). */
  replayAttempts: number
  /** Replays spent on minimizing one confirmed row. */
  maxMinimizeTries?: number
  /** Finding ids continue after these (explore findings of the same run). */
  runId: string
  firstFindingNumber?: number
  /** Absolute path of an artifact (screenshots), or nothing to skip screenshots. */
  artifactPath?: (name: string) => string
  /** Called with the expanded rows before any row runs (write design.md). */
  onDesign?: (rows: readonly DesignRow[]) => Promise<void>
  /**
   * How long failing expectations are re-checked on fresh observations, like Playwright's
   * auto-waiting `expect`: a page that renders after its data arrives (an SPA list) is judged once
   * it settles, not on the first frame. Default 3000; 0 = judge once.
   */
  expectTimeoutMs?: number
  /** Gap between two re-checks. Default 250. */
  expectIntervalMs?: number
}

export type RowStatus = 'pass' | 'confirmed' | 'suspected' | 'spec-question' | 'not-verified'

export interface RowResult {
  row: DesignRow
  status: RowStatus
  detail: string
  durationMs: number
  steps: number
}

export interface DesignRunResult {
  rows: RowResult[]
  findings: Finding[]
  notVerified: { reason: string; detail: string }[]
  steps: number
}

interface Execution {
  /** Not executed to the end: the reason (element missing, reset failed …). */
  blocked?: string
  failures: OracleResult[]
  after?: Observation
  steps: number
  trail: { action: BrowserAction; locator?: Locator; step: string }[]
}

const failureKey = (r: OracleResult) => `${r.oracle}|${r.expected}`

function toAction(
  step: SpecStep,
  vars: Readonly<Record<string, string>>,
  page: Observation,
):
  | { ok: true; actions: { action: BrowserAction; locator?: Locator }[] }
  | { ok: false; reason: string } {
  if ('navigate' in step)
    return {
      ok: true,
      actions: [{ action: { kind: 'navigate', path: substitute(step.navigate, vars) } }],
    }
  if ('press' in step)
    return { ok: true, actions: [{ action: { kind: 'press', key: step.press } }] }
  if ('reload' in step) return { ok: true, actions: [{ action: { kind: 'reload' } }] }
  if ('back' in step) return { ok: true, actions: [{ action: { kind: 'back' } }] }
  const target =
    'click' in step ? step.click : 'clickTwice' in step ? step.clickTwice : step.fill.target
  const resolved = { ...target, ...(target.name ? { name: substitute(target.name, vars) } : {}) }
  const element = matchingElements(page.elements, resolved)[target.nth]
  if (!element) return { ok: false, reason: `요소를 찾지 못함: ${describeStep(step, vars)}` }
  const locator: Locator = { role: element.role, name: element.name, nth: target.nth }
  if ('fill' in step) {
    return {
      ok: true,
      actions: [
        {
          action: { kind: 'fill', ref: element.ref, value: substitute(step.fill.value, vars) },
          locator,
        },
      ],
    }
  }
  return {
    ok: true,
    actions: [
      {
        action: { kind: 'click', ref: element.ref, ...('clickTwice' in step ? { count: 2 } : {}) },
        locator,
      },
    ],
  }
}

/**
 * Runs design rows (one fresh context each), replays failures and returns the row results and the
 * findings. The driver is opened and closed per row.
 */
export async function runDesign(options: DesignRunOptions): Promise<DesignRunResult> {
  const { driver, judge, environment } = options
  const notVerified = new Map<string, { reason: string; detail: string }>()
  let steps = 0

  // ---- html domains read their constraints from the live field first.
  const rows: DesignRow[] = []
  for (const spec of options.specs) {
    const html = new Map<number, FieldConstraints | undefined>()
    for (const [index, check] of spec.checks.checks.entries()) {
      if (!('domain' in check) || check.domain.kind !== 'html') continue
      html.set(index, await probe(check.setup, check.field))
    }
    rows.push(...expandChecks(spec.requirement, spec.checks, html))
  }
  if (options.onDesign) await options.onDesign(rows)

  /** Runs the setup of an `html` check and reads the field's attributes. */
  async function probe(setup: SpecStep[], field: SpecTarget) {
    const run = await execute({ setup, act: [], vars: {}, expect: [] }, { judgeIt: false })
    try {
      if (run.blocked || !run.after || !driver.constraintsOf) return undefined
      const element = matchingElements(run.after.elements, field)[field.nth]
      return element ? await driver.constraintsOf(element.ref) : undefined
    } finally {
      await driver.close()
    }
  }

  async function execute(
    row: Pick<DesignRow, 'setup' | 'act' | 'vars' | 'expect' | 'consistency' | 'unspecified'> &
      Partial<Pick<DesignRow, 'requirement' | 'ac' | 'title'>>,
    opts: { judgeIt?: boolean; setup?: SpecStep[]; screenshot?: string } = {},
  ): Promise<Execution> {
    const trail: Execution['trail'] = []
    const failures: OracleResult[] = []
    let count = 0
    if (!(await options.reset()))
      return { blocked: '테스트 데이터 초기화 실패', failures, steps: 0, trail }
    await driver.open(environment)
    let page = await driver.observe()
    const debugEvents: Observation['events'] = [...page.events] // TEMP(debug B3 eval)
    const observeAndLog = async () => {
      const o = await driver.observe()
      debugEvents.push(...o.events)
      return o
    }
    /** Expectations on the current page, re-checked on fresh observations until they pass. */
    const eventually = async (
      list: readonly SpecExpectation[],
      before: Observation,
      source: string,
      kind: 'specification' | 'consistency',
    ) => {
      const judgeNow = () =>
        judge.expect(list, { before, after: page, vars: row.vars, source, kind })
      let results = judgeNow()
      const deadline = Date.now() + (options.expectTimeoutMs ?? 3_000)
      while (results.some((r) => !r.passed) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, options.expectIntervalMs ?? 250))
        page = await observeAndLog()
        results = judgeNow()
      }
      return results
    }
    const perform = async (
      step: SpecStep,
    ): Promise<{ before: Observation; outcome: ActionOutcome; action: BrowserAction } | string> => {
      const plan = toAction(step, row.vars, page)
      if (!plan.ok) return plan.reason
      let last: { before: Observation; outcome: ActionOutcome; action: BrowserAction } | undefined
      for (const { action, locator } of plan.actions) {
        const before = page
        const outcome = await driver.act(action)
        count++
        trail.push({ action, ...(locator ? { locator } : {}), step: describeStep(step, row.vars) })
        if (outcome.stop) return `안전 중단: ${outcome.stop}`
        page = await observeAndLog()
        last = { before, outcome, action }
      }
      return last as { before: Observation; outcome: ActionOutcome; action: BrowserAction }
    }
    try {
      for (const step of opts.setup ?? row.setup) {
        const done = await perform(step)
        if (typeof done === 'string')
          return { blocked: `준비 단계: ${done}`, failures, steps: count, trail }
        if (!done.outcome.ok)
          return {
            blocked: `준비 단계 실패: ${done.outcome.error ?? ''}`,
            failures,
            steps: count,
            trail,
          }
      }
      if (opts.judgeIt === false) {
        // Probe only: leave the page open for constraintsOf.
        return { failures, after: page, steps: count, trail }
      }
      const source = `${row.requirement ?? 'REQ'}:${row.ac ?? 'AC'}`
      const start = page
      for (const step of row.act) {
        const done = await perform(step)
        if (typeof done === 'string') return { blocked: done, failures, steps: count, trail }
        // Generic oracles watch every step under test (5xx, exceptions, raw values …).
        for (const r of await judge.check({
          before: done.before,
          action: done.action,
          outcome: done.outcome,
          after: page,
        })) {
          if (!r.passed && !r.environmentError) failures.push(r)
        }
      }
      for (const r of await eventually(row.expect, start, source, 'specification')) {
        if (!r.passed) failures.push(r)
      }
      // TEMP(debug B3 eval): show what the page looked like when a count check failed.
      if (process.env.AQF_DEBUG_SNAPSHOT && failures.some((f) => /개 \(/.test(f.actual))) {
        const responses = debugEvents
          .filter((e) => e.kind === 'response' && /\/api\//.test(e.url))
          .map((e) => (e.kind === 'response' ? `${e.method} ${e.url} ${e.status}` : ''))
        process.stdout.write(
          `DEBUG ${row.id} ${page.url}\n${responses.join('\n')}\n${page.snapshot.slice(0, 600)}\nDEBUG-END\n`,
        )
      }
      const after = page
      const ctx = { before: start, after, vars: row.vars, source }
      if (row.unspecified) {
        const r = judge.unspecified(row.unspecified.acceptedIf, row.title ?? '', ctx)
        if (!r.passed) failures.push(r)
      }
      for (const [kind, list] of [
        ['reload', row.consistency?.afterReload],
        ['back', row.consistency?.afterBack],
      ] as const) {
        if (!list) continue
        const done = await perform(kind === 'reload' ? { reload: true } : { back: true })
        if (typeof done === 'string') return { blocked: done, failures, steps: count, trail }
        for (const r of await eventually(list, after, source, 'consistency')) {
          if (!r.passed) failures.push(r)
        }
      }
      return { failures, after, steps: count, trail }
    } finally {
      if (opts.judgeIt !== false) {
        if (opts.screenshot && failures.length > 0) {
          await driver.observe({ screenshot: opts.screenshot }).catch(() => undefined)
        }
        await driver.close()
      }
    }
  }

  // ---- Run every row.
  const results: RowResult[] = []
  const findings: Finding[] = []
  const seen = new Set<string>()
  let next = options.firstFindingNumber ?? 1
  for (const row of rows) {
    const started = Date.now()
    const shotName = `${options.runId}-${row.id.replaceAll(/[^\w-]/g, '_')}.png`
    const first = await execute(
      row,
      options.artifactPath ? { screenshot: options.artifactPath(shotName) } : {},
    )
    const shot =
      options.artifactPath && first.failures.length > 0 ? `artifacts/${shotName}` : undefined
    steps += first.steps
    if (first.blocked) {
      notVerified.set(`${row.id}`, {
        reason: 'design-row-blocked',
        detail: `${row.id}: ${first.blocked}`,
      })
      results.push({
        row,
        status: 'not-verified',
        detail: first.blocked,
        durationMs: Date.now() - started,
        steps: first.steps,
      })
      continue
    }
    if (first.failures.length === 0) {
      results.push({
        row,
        status: 'pass',
        detail: '',
        durationMs: Date.now() - started,
        steps: first.steps,
      })
      continue
    }

    // ---- Replay without any LLM (ADR-025): the same failures must come back every time.
    const keys = new Set(first.failures.map(failureKey))
    const reproducedBy = new Map<string, number>([...keys].map((k) => [k, 0]))
    let attempts = 0
    for (let i = 0; i < options.replayAttempts; i++) {
      const again = await execute(row)
      steps += again.steps
      attempts++
      if (again.blocked) continue
      const got = new Set(again.failures.map(failureKey))
      for (const k of keys) if (got.has(k)) reproducedBy.set(k, (reproducedBy.get(k) ?? 0) + 1)
    }

    let statusRank = 0
    const rank: Record<Verdict, number> = {
      pass: 0,
      'not-verified': 0,
      'spec-question': 1,
      suspected: 2,
      confirmed: 3,
    }
    let status: RowStatus = 'suspected'
    for (const failure of first.failures) {
      const reproduction = { attempts, reproduced: reproducedBy.get(failureKey(failure)) ?? 0 }
      const verdict = judge.verdictOf(failure, reproduction)
      if (verdict === 'pass' || verdict === 'not-verified') continue
      if (rank[verdict] > statusRank) {
        statusRank = rank[verdict]
        status = verdict
      }
      const dedupe = `${failure.oracle}|${failure.expected}|${routePattern(first.after?.url ?? '')}|${failure.source}`
      if (seen.has(dedupe)) continue
      seen.add(dedupe)

      // ---- Minimize confirmed rows: drop setup steps that are not needed to fail.
      let setup = row.setup
      if (verdict === 'confirmed' && setup.length > 1) {
        let tries = options.maxMinimizeTries ?? 4
        for (let i = setup.length - 1; i >= 0 && tries > 0; i--) {
          const candidate = setup.filter((_, j) => j !== i)
          tries--
          const run = await execute(row, { setup: candidate })
          steps += run.steps
          if (!run.blocked && run.failures.some((f) => failureKey(f) === failureKey(failure)))
            setup = candidate
        }
      }

      const id = `F-${options.runId}-${next++}`
      findings.push({
        id,
        verdict:
          verdict === 'confirmed'
            ? 'confirmed'
            : verdict === 'spec-question'
              ? 'spec-question'
              : 'suspected',
        title:
          `[${row.requirement}:${row.ac}] ${row.title}${row.input ? ` (${row.input})` : ''}: ${failure.actual}`.slice(
            0,
            160,
          ),
        severity: verdict === 'confirmed' ? 'sev2' : 'sev4',
        refs: [`${row.requirement}:${row.ac}`],
        oracle: failure.oracle,
        expected: failure.expected,
        source: failure.source,
        actual: failure.actual,
        steps: [...setup, ...row.act].map((s) => describeStep(s, row.vars)),
        actions: first.trail.map((t) => ({
          action: t.action,
          ...(t.locator ? { locator: t.locator } : {}),
        })),
        reproduction,
        evidence: {
          screenshots: shot ? [shot] : [],
          events: (first.after?.events ?? []).slice(0, 20),
        },
        url: first.after?.url ?? '',
      })
    }
    if (statusRank === 0) status = 'pass'
    results.push({
      row,
      status,
      detail: first.failures.map((f) => `${f.expected} → ${f.actual}`).join('; '),
      durationMs: Date.now() - started,
      steps: first.steps,
    })
  }
  return { rows: results, findings, notVerified: [...notVerified.values()], steps }
}

/**
 * Row results → a normalized test run (`[REQ-008:AC2] (explore) …`), so `qa trace` and the
 * dashboard show black-box coverage next to unit and E2E tests.
 */
export function designTestRun(
  results: readonly RowResult[],
  started: number,
  stopped: number,
): TestRunResult {
  const status = (s: RowStatus): TestCase['status'] =>
    s === 'pass'
      ? 'passed'
      : s === 'confirmed'
        ? 'failed'
        : s === 'not-verified'
          ? 'skipped'
          : 'other'
  const tests = results.map((r): TestCase => ({
    name: `[${r.row.requirement}:${r.row.ac}] (explore) ${r.row.title}${r.row.input ? ` — 입력 ${r.row.input}` : ''}`,
    status: status(r.status),
    duration: r.durationMs,
    suite: ['explore', r.row.requirement],
    tags: [],
    flaky: r.status === 'suspected',
  }))
  const count = (s: string) => tests.filter((t) => t.status === s).length
  return {
    results: {
      tool: { name: 'aqf-explore' },
      summary: {
        tests: tests.length,
        passed: count('passed'),
        failed: count('failed'),
        skipped: count('skipped'),
        pending: 0,
        other: count('other'),
        start: started,
        stop: stopped,
      },
      tests,
    },
  }
}
