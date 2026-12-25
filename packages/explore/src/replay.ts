import type {
  BrowserAction,
  BrowserDriver,
  Finding,
  Locator,
  Observation,
  OracleResult,
  ResolvedEnvironment,
} from '@aqf/core'
import type { Judge } from './explorer.ts'
import { logIn } from './login.ts'

/*
 * The Replayer (docs/blackbox-qa.md §5.3, §7, ADR-025, track B3): re-runs the recorded actions of
 * an explore-mode finding in a fresh context on freshly reset data, with no LLM, and checks that
 * the same oracle fails the same way at the end. Element refs of the recording are stale, so each
 * action is re-targeted through its stored role + accessible name locator.
 */

export interface ReplayOptions {
  environment: ResolvedEnvironment
  driver: BrowserDriver
  judge: Judge
  reset: () => Promise<boolean>
  attempts: number
}

export interface ReplayResult {
  attempts: number
  reproduced: number
  steps: number
}

const symptom = (text: string) => text.replaceAll(/\d+/g, '#')

/** The ref of the element a stored locator points at in the current page, if it is there. */
export function refOf(page: Observation, locator: Locator): string | undefined {
  const same = page.elements.filter((e) => e.role === locator.role && e.name === locator.name)
  return same[locator.nth]?.ref
}

/** One action of the recording, re-targeted to the current page (or why it cannot be). */
export function retarget(
  recorded: { action: BrowserAction; locator?: Locator },
  page: Observation,
): BrowserAction | undefined {
  const { action, locator } = recorded
  if (!('ref' in action)) return action
  if (!locator) return undefined
  const ref = refOf(page, locator)
  return ref === undefined ? undefined : { ...action, ref }
}

/** Does this run of the oracles show the finding's failure again? */
export function sameFailure(
  finding: Pick<Finding, 'oracle' | 'actual'>,
  results: readonly OracleResult[],
): boolean {
  return results.some(
    (r) =>
      !r.passed && r.oracle === finding.oracle && symptom(r.actual) === symptom(finding.actual),
  )
}

async function once(
  finding: Finding,
  options: ReplayOptions,
  actions: Finding['actions'],
): Promise<{ reproduced: boolean; steps: number }> {
  const { driver, judge } = options
  if (!(await options.reset())) return { reproduced: false, steps: 0 }
  await driver.open(options.environment)
  let steps = 0
  try {
    // The recording starts after the explorer's log-in, so a replay logs in the same way first.
    if (!(await logIn(driver, options.environment)).ok) return { reproduced: false, steps }
    let page = await driver.observe()
    // A symptom already on the first page (after the reset) counts: page-load failures.
    const first = await judge.check({ before: null, action: null, outcome: null, after: page })
    if (sameFailure(finding, first)) return { reproduced: true, steps }
    for (const recorded of actions) {
      const action = retarget(recorded, page)
      if (!action) return { reproduced: false, steps }
      const before = page
      const outcome = await driver.act(action)
      steps++
      if (outcome.stop) return { reproduced: false, steps }
      page = await driver.observe()
      const results = await judge.check({ before, action, outcome, after: page })
      if (sameFailure(finding, results)) return { reproduced: true, steps }
    }
    return { reproduced: false, steps }
  } finally {
    await driver.close()
  }
}

/** Replays a finding `attempts` times. */
export async function replayFinding(
  finding: Finding,
  options: ReplayOptions,
): Promise<ReplayResult> {
  let reproduced = 0
  let steps = 0
  for (let i = 0; i < options.attempts; i++) {
    const run = await once(finding, options, finding.actions)
    steps += run.steps
    if (run.reproduced) reproduced++
  }
  return { attempts: options.attempts, reproduced, steps }
}

/**
 * Delta debugging, reduced (§7): drops recorded actions from the front while the failure still
 * reproduces, within `maxTries` replays. Returns the shortest reproducing suffix.
 */
export async function minimizeFinding(
  finding: Finding,
  options: ReplayOptions,
  maxTries = 4,
): Promise<{ actions: Finding['actions']; steps: number }> {
  let actions = finding.actions
  let steps = 0
  let low = 0
  let high = actions.length
  // Binary search for the largest prefix we can cut.
  for (let tries = 0; tries < maxTries && low < high; tries++) {
    const mid = Math.ceil((low + high) / 2)
    const candidate = finding.actions.slice(mid)
    const run = await once(finding, options, candidate)
    steps += run.steps
    if (run.reproduced) {
      low = mid
      actions = candidate
    } else {
      high = mid - 1
    }
  }
  return { actions, steps }
}
