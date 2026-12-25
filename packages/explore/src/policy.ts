import {
  isHostAllowed,
  isRiskyActionName,
  type BrowserAction,
  type Observation,
  type PageElement,
  type ResolvedEnvironment,
} from '@aqf/core'
import { actionSignature } from './state.ts'

export interface Candidate {
  action: BrowserAction
  element?: PageElement
  signature: string
}

export interface Skipped {
  reason: 'risky-action' | 'foreign-link'
  detail: string
}

const CLICKABLE = new Set([
  'button',
  'link',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
])
const FILLABLE = new Set(['textbox', 'searchbox', 'spinbutton'])

/**
 * Generic input classes of the deterministic baseline (docs/blackbox-qa.md §4.3): typical text,
 * empty, zero, negative, small, huge, decimal, blank, markup, long. Spec-derived boundary values
 * arrive with the design mode (B3).
 */
export const GENERIC_INPUTS: readonly string[] = [
  'qa-text',
  '',
  '0',
  '-1',
  '1',
  '99999999999',
  '1.5',
  ' ',
  '<b>qa</b>',
  'a'.repeat(256),
]

export interface CandidateOptions {
  /** Charters may allow irreversible actions in a mutable environment; never by default. */
  allowRisky?: boolean
  inputs?: readonly string[]
}

/**
 * Every action the deterministic policy may take on this page, in the order it prefers them:
 * every input with the first input class, then the clicks (they may submit or navigate), then the
 * remaining classes class by class, then the consistency actions reload and back. Filling every
 * class of every input first kept a form with several inputs from ever being submitted before
 * the no-progress limit (evals/coverage-lab).
 */
export function candidates(
  observation: Observation,
  state: string,
  environment: ResolvedEnvironment,
  options: CandidateOptions = {},
): { candidates: Candidate[]; skipped: Skipped[] } {
  /** fills[k]: every input with input class k. */
  const fills: Candidate[][] = []
  const clicks: Candidate[] = []
  const skipped: Skipped[] = []
  const inputs = options.inputs ?? GENERIC_INPUTS
  for (const element of observation.elements) {
    if (element.disabled) continue
    if (FILLABLE.has(element.role)) {
      inputs.forEach((value, k) => {
        const action: BrowserAction = { kind: 'fill', ref: element.ref, value }
        ;(fills[k] ??= []).push({
          action,
          element,
          signature: actionSignature(state, action, element),
        })
      })
    } else if (CLICKABLE.has(element.role)) {
      if (!options.allowRisky && isRiskyActionName(element.name)) {
        skipped.push({ reason: 'risky-action', detail: `${element.role} "${element.name}"` })
        continue
      }
      if (
        element.url !== undefined &&
        !isHostAllowed(environment, resolve(element.url, observation.url))
      ) {
        skipped.push({ reason: 'foreign-link', detail: element.url })
        continue
      }
      const action: BrowserAction = { kind: 'click', ref: element.ref }
      clicks.push({ action, element, signature: actionSignature(state, action, element) })
    }
  }
  const meta = (['reload', 'back'] as const).map((kind): Candidate => {
    const action: BrowserAction = { kind }
    return { action, signature: actionSignature(state, action) }
  })
  const [first = [], ...rest] = fills
  return { candidates: [...first, ...clicks, ...rest.flat(), ...meta], skipped }
}

function resolve(url: string, base: string): string {
  try {
    return new URL(url, base).toString()
  } catch {
    return url
  }
}

/** One human-readable reproduction step. */
export function describeAction(action: BrowserAction, element?: PageElement): string {
  const target = element ? `${element.role} "${element.name}"` : ''
  switch (action.kind) {
    case 'navigate':
      return `${action.path} 로 이동`
    case 'click':
      return `${target} 클릭`
    case 'hover':
      return `${target} 위에 마우스`
    case 'fill':
      return typeof action.value === 'string'
        ? `${target} 에 ${JSON.stringify(action.value.length > 40 ? `${action.value.slice(0, 40)}…` : action.value)} 입력`
        : `${target} 에 비밀값 ${action.value.secret} 입력`
    case 'select':
      return `${target} 에서 "${action.option}" 선택`
    case 'press':
      return `${action.key} 키`
    case 'back':
      return '뒤로 가기'
    case 'reload':
      return '새로고침'
    case 'wait':
      return `${action.for} 대기`
    case 'waitFor':
      return `${JSON.stringify(action.text)} 이(가) 보일 때까지 최대 ${Math.round(action.timeoutMs / 1000)}초 대기`
  }
}
