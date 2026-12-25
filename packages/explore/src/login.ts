import {
  namePatternOf,
  type BrowserAction,
  type BrowserDriver,
  type ResolvedEnvironment,
  type SpecStep,
  type TestAccount,
} from '@aqf/core'
import { describeStep } from './design.ts'
import { toAction } from './design-run.ts'

export type LoginResult =
  | { ok: true; steps: number }
  | { ok: false; steps: number; reason: string }

/** `{user}` / `{password}` in a log-in fill → the account's secret (an env variable name). */
function withSecret(action: BrowserAction, step: SpecStep, account: TestAccount): BrowserAction {
  if (action.kind !== 'fill' || !('fill' in step)) return action
  if (step.fill.value === '{user}') return { ...action, value: { secret: account.user } }
  if (step.fill.value === '{password}') return { ...action, value: { secret: account.password } }
  return action
}

/**
 * Logs in with the environment's `login` steps (docs/blackbox-qa.md §3.2) on an opened driver:
 * the explorer runs it before the first observation, the replayer before every replay. Nothing
 * to do without `login`. Secret values never leave the driver, which also masks them (§9.3).
 */
export async function logIn(
  driver: BrowserDriver,
  environment: ResolvedEnvironment,
): Promise<LoginResult> {
  const login = environment.login
  if (!login) return { ok: true, steps: 0 }
  const account = environment.accounts.find((a) => a.role === login.account)
  if (!account) {
    return { ok: false, steps: 0, reason: `로그인: 계정 "${login.account}"이(가) 없습니다` }
  }
  let steps = 0
  let page = await driver.observe()
  for (const step of login.steps) {
    const converted = toAction(step, {}, page)
    if (!converted.ok) return { ok: false, steps, reason: `로그인: ${converted.reason}` }
    for (const { action } of converted.actions) {
      const outcome = await driver.act(withSecret(action, step, account))
      steps++
      if (!outcome.ok || outcome.stop) {
        const why = outcome.stop ?? outcome.error ?? '실패'
        return { ok: false, steps, reason: `로그인: ${describeStep(step)} — ${why}` }
      }
      page = await driver.observe()
    }
  }
  if (login.successText) {
    const pattern = namePatternOf(login.successText)
    const shown =
      typeof pattern === 'string' ? page.snapshot.includes(pattern) : pattern.test(page.snapshot)
    if (!shown) {
      return { ok: false, steps, reason: `로그인 후 "${login.successText}"이(가) 보이지 않습니다` }
    }
  }
  return { ok: true, steps }
}
