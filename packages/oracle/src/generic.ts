import { hostOf, type Oracle, type OracleInput, type OracleResult } from '@aqf/core'

type Result = Omit<OracleResult, 'environmentError'> & { environmentError?: boolean }

const SOURCE = 'generic'

function pass(oracle: string, expected: string): Result {
  return {
    oracle,
    kind: 'generic',
    passed: true,
    expected,
    source: SOURCE,
    actual: '-',
    deterministic: true,
  }
}

/** A deterministic generic oracle: `failures` returns what went wrong, nothing means pass. */
function oracle(
  name: string,
  expected: string,
  failures: (
    input: OracleInput,
  ) => Omit<Result, 'oracle' | 'kind' | 'expected' | 'source' | 'passed'>[],
): Oracle {
  return {
    name,
    async check(input) {
      const failed = failures(input).map((f) => ({
        oracle: name,
        kind: 'generic' as const,
        passed: false,
        expected,
        source: SOURCE,
        ...f,
      }))
      return failed.length > 0 ? failed : [pass(name, expected)]
    },
  }
}

const sameHost = (input: OracleInput, url: string) => {
  const page = hostOf(input.after.url)
  return page !== null && hostOf(url) === page
}

/** Gateway errors on the page itself mean the service is down: not a defect of the feature. */
const GATEWAY = new Set([502, 503, 504])

export const serverErrorOracle = oracle('http-5xx', 'HTTP 5xx 응답 없음', ({ after }) =>
  after.events.flatMap((event) =>
    event.kind === 'response' && event.status >= 500
      ? [
          {
            actual: `${event.method} ${event.url} → ${event.status}`,
            deterministic: true,
            environmentError: event.resourceType === 'document' && GATEWAY.has(event.status),
          },
        ]
      : [],
  ),
)

export const uncaughtExceptionOracle = oracle(
  'uncaught-exception',
  '처리되지 않은 JavaScript 예외 없음',
  ({ after }) =>
    after.events.flatMap((event) =>
      event.kind === 'page-error' ? [{ actual: event.message, deterministic: true }] : [],
    ),
)

/** Chromium's console line for an HTTP error status; http-5xx and broken-link judge those. */
const HTTP_STATUS_MESSAGE = /^Failed to load resource: the server responded with a status of \d+/

/** Console errors are often third-party noise, so they never confirm a defect on their own. */
export const consoleErrorOracle = oracle('console-error', '콘솔 error 없음', ({ after }) =>
  after.events.flatMap((event) =>
    event.kind === 'console' && event.level === 'error' && !HTTP_STATUS_MESSAGE.test(event.text)
      ? [{ actual: event.text, deterministic: false }]
      : [],
  ),
)

/** API calls answer 404 for a missing item by design: a broken link is a document or resource. */
const API_REQUESTS = new Set(['fetch', 'xhr'])

export const brokenLinkOracle = oracle(
  'broken-link',
  '같은 호스트의 문서·리소스가 404가 아님',
  (input) =>
    input.after.events.flatMap((event) =>
      event.kind === 'response' &&
      event.status === 404 &&
      !API_REQUESTS.has(event.resourceType) &&
      sameHost(input, event.url)
        ? [
            {
              actual: `${event.method} ${event.url} → 404 (${event.resourceType})`,
              deterministic: true,
            },
          ]
        : [],
    ),
)

// Programming values that leaked into the UI. `null` is left out: it is a legitimate word.
const RAW_VALUE = /(?<![\w-])(undefined|NaN)(?![\w-])|\[object Object\]/

/** Text lines of the aria snapshot, without the values we typed ourselves. */
function visibleText(snapshot: string): string[] {
  return snapshot
    .split('\n')
    .filter((line) => !/^\s*- (textbox|searchbox|spinbutton|combobox)\b/.test(line))
    .filter((line) => !/^\s*- \/url:/.test(line))
}

export const rawValueOracle = oracle(
  'raw-value-leak',
  '화면에 undefined · NaN · [object Object] 같은 내부 값이 보이지 않음',
  ({ before, after }) => {
    const seenBefore = new Set(before ? visibleText(before.snapshot) : [])
    return visibleText(after.snapshot)
      .filter((line) => RAW_VALUE.test(line) && !seenBefore.has(line))
      .map((line) => ({ actual: line.trim(), deterministic: true }))
  },
)

/**
 * An action that timed out is evidence of a hang, but timeouts are flaky: never confirmed alone.
 * A target that was gone when the action ran (`target.matches === 0`) is not a hang: the page
 * changed after the observation (client-side rendering), so the explorer's view was stale.
 */
export const actionTimeoutOracle = oracle(
  'action-timeout',
  '행동이 제한 시간 안에 끝남',
  ({ outcome }) =>
    outcome && !outcome.ok && /timeout/i.test(outcome.error ?? '') && outcome.target?.matches !== 0
      ? [{ actual: outcome.error ?? 'timeout', deterministic: false }]
      : [],
)

/** The generic oracles of docs/blackbox-qa.md §5.2. Accessibility (axe) comes later. */
export function genericOracles(): Oracle[] {
  return [
    serverErrorOracle,
    uncaughtExceptionOracle,
    consoleErrorOracle,
    brokenLinkOracle,
    rawValueOracle,
    actionTimeoutOracle,
  ]
}
