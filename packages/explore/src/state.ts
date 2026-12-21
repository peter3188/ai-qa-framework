import { createHash } from 'node:crypto'
import type { BrowserAction, Observation, PageElement } from '@aqf/core'

/** `/products/123/reviews/9f8e…` → `/products/:id/reviews/:id`; query keys kept, values dropped. */
export function routePattern(url: string): string {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return url
  }
  const path = parsed.pathname
    .split('/')
    .map((segment) =>
      /^\d+$/.test(segment) ||
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment) ||
      /^[0-9a-f]{16,}$/i.test(segment)
        ? ':id'
        : segment,
    )
    .join('/')
  const keys = [...new Set(parsed.searchParams.keys())].sort()
  return keys.length > 0 ? `${path}?${keys.join('&')}` : path
}

/** Numbers vary (prices, counts, dates): they do not make a new state. */
export function normalizeName(name: string): string {
  return name
    .replaceAll(/\d+(?:[.,]\d+)*/g, '#')
    .replaceAll(/\s+/g, ' ')
    .trim()
}

const short = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12)

/**
 * The abstract state of a page (docs/blackbox-qa.md §4.4): route pattern + the structure of its
 * interactive elements. Repeated siblings (list rows) beyond two collapse into one entry, so a
 * longer list is not a new state.
 */
export function abstractState(observation: Observation): string {
  const parts: string[] = []
  const counts = new Map<string, number>()
  for (const element of observation.elements) {
    const key = `${element.role}:${normalizeName(element.name)}:${element.disabled ? 'off' : 'on'}`
    const count = (counts.get(key) ?? 0) + 1
    counts.set(key, count)
    if (count <= 2) parts.push(key)
  }
  const dialogs = observation.events.filter((e) => e.kind === 'dialog').length
  return short(JSON.stringify([routePattern(observation.url), parts, dialogs > 0]))
}

/** Input values are grouped into classes, so `fill 5` and `fill 7` are the same kind of action. */
export function inputClass(value: string): string {
  if (value === '') return 'empty'
  if (value.trim() === '') return 'blank'
  if (/^-\d+$/.test(value)) return 'negative'
  if (/^0+$/.test(value)) return 'zero'
  if (/^\d{1,6}$/.test(value)) return 'small-int'
  if (/^\d+$/.test(value)) return 'large-int'
  if (/^-?\d*[.,]\d+$/.test(value)) return 'decimal'
  if (/[<>"'&]/.test(value)) return 'markup'
  if (value.length > 100) return 'long'
  return 'text'
}

/** `state | kind | role | name | input class` — the unit of "already tried" (§4.4). */
export function actionSignature(
  state: string,
  action: BrowserAction,
  element?: Pick<PageElement, 'role' | 'name'>,
): string {
  const target = element ? `${element.role}|${normalizeName(element.name)}` : '-|-'
  const detail =
    action.kind === 'fill'
      ? typeof action.value === 'string'
        ? inputClass(action.value)
        : 'secret'
      : action.kind === 'navigate'
        ? routePattern(`http://x${action.path}`)
        : action.kind === 'select'
          ? action.option
          : action.kind === 'press'
            ? action.key
            : action.kind === 'wait'
              ? action.for
              : action.kind === 'waitFor'
                ? action.text
                : ''
  return [state, action.kind, target, detail].join('|')
}

/**
 * Detects the explorer going round in circles: the last states repeat a cycle of 2–3 different
 * states at least `repeats` times. Staying in one state (filling a form) is not a loop: action
 * signatures already stop repeats there.
 */
export function inLoop(states: readonly string[], repeats = 3): boolean {
  for (let period = 2; period <= 3; period++) {
    const needed = period * repeats
    if (states.length < needed) continue
    const tail = states.slice(-needed)
    const cycle = tail.slice(0, period)
    if (new Set(cycle).size < period) continue
    if (tail.every((state, i) => state === cycle[i % period])) return true
  }
  return false
}
