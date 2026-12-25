import {
  explorationRunSchema,
  type ActionOutcome,
  type BlackboxBudgets,
  type BrowserAction,
  type BrowserDriver,
  type ExplorationRun,
  type ExplorationStore,
  type ExplorerCheckpoint,
  type Finding,
  type JournalEvent,
  type Locator,
  type Observation,
  type OracleInput,
  type OracleResult,
  type PageElement,
  type ResolvedEnvironment,
  type StopReason,
  type Verdict,
} from '@aqf/core'
import { deterministicPolicy, type Policy } from './llm-policy.ts'
import { logIn } from './login.ts'
import { candidates, describeAction, type CandidateOptions } from './policy.ts'
import { abstractState, actionSignature, inLoop } from './state.ts'

/** Oracles and the verdict rules, injected by the caller (explore must not import @aqf/oracle). */
export interface Judge {
  check(input: OracleInput): Promise<OracleResult[]>
  verdictOf(result: OracleResult): Verdict
  key(result: OracleResult, state: string): string
}

export interface ExploreOptions {
  runId: string
  environment: ResolvedEnvironment
  driver: BrowserDriver
  judge: Judge
  store: ExplorationStore
  budgets: BlackboxBudgets
  candidateOptions?: CandidateOptions
  /** Absolute path for an artifact file (screenshots, trace), or nothing to skip artifacts. */
  artifactPath?: (name: string) => string
  /** Who picks the next action (track B4). Default: the deterministic baseline. */
  policy?: Policy
  /** Continue a stopped run from its checkpoint (`qa explore resume`). */
  resumeFrom?: ExplorerCheckpoint
  /** Clock, for tests. */
  now?: () => Date
}

/**
 * Actions kept for a finding's replay. A replay starts from reset data on the start page, so the
 * trail is the whole path since the run started (a suffix cannot reach the same state); the cap
 * only bounds memory for very long runs (well above the default step budget).
 */
const MAX_TRAIL = 1_000
/** This many environment errors (service down) in a run stop it. */
const MAX_ENVIRONMENT_ERRORS = 3

interface StateInfo {
  path: string
  /** Untried candidates were left when the explorer last stood here. */
  pending: boolean
}

const pathOf = (url: string) => {
  try {
    const parsed = new URL(url)
    return `${parsed.pathname}${parsed.search}`
  } catch {
    return '/'
  }
}

/**
 * The exploration loop of docs/blackbox-qa.md §4.1 (policy: deterministic by default, LLM in B4):
 * observe → abstract state → oracles → candidates → the policy picks one → act → repeat,
 * within the budgets of §4.5. Every step goes to the journal; the run summary is returned.
 */
export async function explore(options: ExploreOptions): Promise<ExplorationRun> {
  const { driver, judge, store, budgets, environment, runId } = options
  const policy = options.policy ?? deterministicPolicy()
  const resume = options.resumeFrom
  const now = options.now ?? (() => new Date())
  const started = now()
  const at = () => now().toISOString()
  const journal = (event: JournalEvent) => store.append(event)

  const states = new Map<string, StateInfo>(Object.entries(resume?.states ?? {}))
  const tried = new Map<string, number>(Object.entries(resume?.tried ?? {}))
  const banned = new Set<string>(resume?.banned ?? [])
  const history: string[] = []
  const recentSignatures: string[] = []
  const transitions = new Set<string>()
  /** 1-switch coverage: consecutive transition pairs (docs/blackbox-qa.md §4.3). */
  const transitionPairs = new Set<string>()
  let lastTransition: string | undefined
  const trail: { action: BrowserAction; locator?: Locator; step: string }[] = []
  const findings = new Map<string, Finding>()
  const notVerified = new Map<string, { reason: string; detail: string }>()
  const verdicts = { confirmed: 0, suspected: 0, 'spec-question': 0, pass: 0, 'not-verified': 0 }
  let environmentErrors = 0
  let step = resume?.step ?? 0
  let noProgress = 0
  let stop: { reason: StopReason; detail: string } | undefined
  let tracePath: string | null = null

  await journal({ type: 'start', at: at(), runId, environment: environment.name })
  await driver.open(environment)
  // Before the trace starts: the trace would record the typed password (§9.3).
  const login = await logIn(driver, environment)
  if (options.artifactPath) await driver.startTrace()
  const resumePath = resume?.url ? pathOf(resume.url) : undefined
  if (resumePath && resumePath !== '/') {
    const action: BrowserAction = { kind: 'navigate', path: resumePath }
    await driver.act(action)
    // A replay starts on the start page: it has to get back here first.
    trail.push({ action, step: `${resumePath}로 이동` })
  }

  let before: Observation | null = null
  let lastAction: BrowserAction | null = null
  let lastOutcome: ActionOutcome | null = null
  let observation: Observation

  try {
    if (!login.ok) {
      stop = { reason: 'environment-error', detail: login.reason }
      notVerified.set('login', { reason: 'environment-error', detail: login.reason })
    }
    observation = await driver.observe()
    while (!stop) {
      const state = abstractState(observation)
      const newState = !states.has(state)
      states.set(state, {
        path: pathOf(observation.url),
        pending: states.get(state)?.pending ?? true,
      })
      history.push(state)
      await journal({
        type: 'observe',
        at: at(),
        step,
        url: observation.url,
        state,
        elements: observation.elements.length,
      })

      // ---- Oracles judge the transition (ADR-023: they never see why the action was chosen).
      const results = await judge.check({
        before,
        action: lastAction,
        outcome: lastOutcome,
        after: observation,
      })
      let newVerdict = false
      let allPassed = true
      for (const result of results) {
        await journal({ type: 'oracle', at: at(), step, result })
        const verdict = judge.verdictOf(result)
        if (verdict === 'pass') continue
        allPassed = false
        if (verdict === 'not-verified') {
          environmentErrors++
          notVerified.set(`env|${result.actual}`, {
            reason: 'environment-error',
            detail: result.actual,
          })
          continue
        }
        const key = judge.key(result, state)
        if (findings.has(key)) continue
        newVerdict = true
        findings.set(key, await finding(result, verdict, observation))
      }
      if (allPassed) verdicts.pass++

      noProgress = newState || newVerdict ? 0 : noProgress + 1
      const checkpoint: ExplorerCheckpoint = {
        step,
        url: observation.url,
        states: Object.fromEntries(states),
        tried: Object.fromEntries(tried),
        banned: [...banned],
        usage: policy.usage(),
      }
      await store.saveCheckpoint(checkpoint)

      // ---- Stop conditions.
      const elapsedMs = now().getTime() - started.getTime()
      if (lastOutcome?.stop) stop = { reason: 'safety-stop', detail: lastOutcome.stop }
      else if (await store.stopRequested?.()) {
        stop = { reason: 'stopped-by-user', detail: 'qa explore stop' }
      } else if (environmentErrors >= MAX_ENVIRONMENT_ERRORS) {
        stop = { reason: 'environment-error', detail: `${environmentErrors} environment errors` }
      } else if (step >= budgets.maxSteps) stop = { reason: 'max-steps', detail: `${step} steps` }
      else if (elapsedMs >= budgets.maxWallMinutes * 60_000) {
        stop = { reason: 'max-wall-time', detail: `${Math.round(elapsedMs / 1000)}s` }
      } else if (noProgress >= budgets.noProgressLimit) {
        stop = {
          reason: 'no-progress',
          detail: `${noProgress} steps without a new state or verdict`,
        }
      }
      if (stop) break

      if (inLoop(history)) {
        // Going round in circles: never repeat the actions of the cycle.
        for (const signature of recentSignatures.slice(-6)) banned.add(signature)
      }

      // ---- Choose the next action: the policy picks among the untried candidates (ADR-024).
      const { candidates: all, skipped } = candidates(
        observation,
        state,
        environment,
        options.candidateOptions,
      )
      for (const s of skipped)
        notVerified.set(`${s.reason}|${s.detail}`, { reason: s.reason, detail: s.detail })
      const open = all.filter(
        (c) =>
          !banned.has(c.signature) && (tried.get(c.signature) ?? 0) < budgets.maxRepeatPerSignature,
      )
      const info = states.get(state) as StateInfo
      info.pending = open.length > 1

      let action: BrowserAction
      let element: PageElement | undefined
      let signature: string
      if (open.length > 0) {
        const choice = await policy.choose({
          step,
          observation,
          newState,
          open,
          progress: {
            states: states.size,
            findings: [...findings.values()].map((f) => f.title),
            recent: trail.slice(-5).map((t) => t.step),
          },
        })
        action = choice.candidate.action
        element = choice.candidate.element
        signature = choice.candidate.signature
        if (choice.by === 'llm' || choice.fallback !== undefined) {
          await journal({
            type: 'decide',
            at: at(),
            step,
            by: choice.by,
            signature,
            reason: choice.reason,
            ...(choice.fallback !== undefined ? { fallback: choice.fallback } : {}),
            ...(choice.tokens !== undefined ? { tokens: choice.tokens } : {}),
          })
        }
      } else {
        // Nothing left here: go back to a known state that still had untried actions.
        const target = [...states].find(([s, i]) => s !== state && i.pending)
        if (!target) {
          stop = { reason: 'no-candidates', detail: `${states.size} states explored` }
          break
        }
        target[1].pending = false
        action = { kind: 'navigate', path: target[1].path }
        signature = actionSignature(state, action)
      }

      const locator = element ? driver.locatorOf(element.ref) : undefined
      const outcome = await driver.act(action)
      step++
      tried.set(signature, (tried.get(signature) ?? 0) + 1)
      recentSignatures.push(signature)
      const transition = `${state}>${signature}`
      transitions.add(transition)
      if (lastTransition !== undefined) transitionPairs.add(`${lastTransition}>>${transition}`)
      lastTransition = transition
      await journal({
        type: 'act',
        at: at(),
        step,
        action,
        ...(locator ? { locator } : {}),
        signature,
        outcome,
      })
      if (!outcome.ok && !outcome.stop) {
        notVerified.set(`action|${signature}`, {
          reason: 'action-failed',
          detail: `${describeAction(action, element)}: ${outcome.error ?? 'failed'}`,
        })
      }
      trail.push({ action, ...(locator ? { locator } : {}), step: describeAction(action, element) })
      if (trail.length > MAX_TRAIL) trail.shift()

      before = observation
      lastAction = action
      lastOutcome = outcome
      observation = await driver.observe()
    }
  } finally {
    const reason = stop ?? { reason: 'stopped-by-user' as const, detail: 'interrupted' }
    await journal({ type: 'stop', at: at(), reason: reason.reason, detail: reason.detail })
    if (options.artifactPath) {
      tracePath = await driver.stopTrace(options.artifactPath('trace.zip')).catch(() => null)
    }
    await driver.close()
  }

  async function finding(
    result: OracleResult,
    verdict: Verdict,
    page: Observation,
  ): Promise<Finding> {
    const id = `F-${runId}-${findings.size + 1}`
    let screenshot: string | undefined
    if (options.artifactPath) {
      const name = `${id}.png`
      await driver.observe({ screenshot: options.artifactPath(name) }).catch(() => undefined)
      screenshot = `artifacts/${name}`
    }
    return {
      id,
      verdict:
        verdict === 'confirmed'
          ? 'confirmed'
          : verdict === 'spec-question'
            ? 'spec-question'
            : 'suspected',
      title: `${result.oracle}: ${result.actual}`.slice(0, 160),
      severity: result.deterministic ? 'sev3' : 'sev4',
      refs: [],
      oracle: result.oracle,
      expected: result.expected,
      source: result.source,
      actual: result.actual,
      steps: trail.map((t) => t.step),
      actions: trail.map((t) => ({
        action: t.action,
        ...(t.locator ? { locator: t.locator } : {}),
      })),
      // Replay (B3) fills this in; until then nothing is confirmed (ADR-025).
      reproduction: { attempts: 0, reproduced: 0 },
      evidence: {
        screenshots: screenshot ? [screenshot] : [],
        events: page.events.slice(0, 20),
      },
      url: page.url,
    }
  }

  for (const f of findings.values()) verdicts[f.verdict]++
  verdicts['not-verified'] = notVerified.size
  const finished = now()
  const run = explorationRunSchema.parse({
    id: runId,
    environment: environment.name,
    baseUrl: environment.baseUrl,
    mode: 'explore',
    policy: policy.name,
    startedAt: started.toISOString(),
    finishedAt: finished.toISOString(),
    stopReason: stop?.reason ?? 'stopped-by-user',
    usage: {
      steps: step,
      ...policy.usage(),
      wallMs: finished.getTime() - started.getTime(),
    },
    coverage: {
      states: states.size,
      transitions: transitions.size,
      transitionPairs: transitionPairs.size,
    },
    verdicts,
    notVerified: [...notVerified.values()],
    findings: [...findings.values()].map((f) =>
      tracePath ? { ...f, evidence: { ...f.evidence, trace: 'artifacts/trace.zip' } } : f,
    ),
  })
  await store.saveRun(run)
  return run
}
