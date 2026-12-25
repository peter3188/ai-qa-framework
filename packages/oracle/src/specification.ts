import {
  describeTarget,
  matchingElements,
  namePatternOf,
  substitute,
  unquoteAriaLine,
  type Observation,
  type OracleResult,
  type SpecExpectation,
  type SpecTarget,
} from '@aqf/core'

/*
 * Specification and consistency oracles (docs/blackbox-qa.md §5.2, track B3). Each expectation
 * of a design row is evaluated deterministically against the observation after the step under
 * test. The expected value comes from the requirement (the row's `source`), never from the page.
 */

export interface ExpectationContext {
  /** The page before the step under test (for `noChange`). */
  before: Observation | null
  after: Observation
  vars: Readonly<Record<string, string>>
  /** `REQ-008:AC2` — where the expectation comes from. */
  source: string
  kind: 'specification' | 'consistency'
}

interface Check {
  passed: boolean
  expected: string
  actual: string
}

const textPattern = (text: string) => namePatternOf(text)

function contains(haystack: string, text: string): boolean {
  const pattern = textPattern(text)
  return typeof pattern === 'string' ? haystack.includes(pattern) : pattern.test(haystack)
}

/** The visible text of one aria snapshot line: `- term: 할인` → 할인, `- link "사과"` → 사과. */
export function lineText(raw: string): string {
  const line = unquoteAriaLine(raw)
  const quoted = /^\s*- [a-z]+ "((?:[^"\\]|\\.)*)"/.exec(line)
  const colon = /^\s*- [a-z/]+(?: "[^"]*")?(?: \[[^\]]*\])*:\s*(.*)$/.exec(line)
  const value = colon?.[1]?.trim()
  if (value) return value.replace(/^"(.*)"$/, '$1')
  return quoted?.[1] ?? ''
}

/** The text shown right after the line whose text is `label` (term → definition …). */
export function labeledValue(snapshot: string, label: string): string | undefined {
  const lines = snapshot.split('\n')
  const at = lines.findIndex((line) => lineText(line) === label)
  if (at < 0) return undefined
  for (const line of lines.slice(at + 1)) {
    const text = lineText(line)
    if (text !== '') return text
  }
  return undefined
}

// `- role "name" [attr]…` — one element line of Playwright's aria snapshot.
const NODE_LINE = /^\s*- ([a-z]+)(?: "((?:[^"\\]|\\.)*)")?((?: \[[^\]]*\])*)/

interface SnapshotNode {
  role: string
  name: string
  disabled: boolean
}

/**
 * Every element line of the snapshot (headings, list items, cells …). The observation's
 * `elements` hold only what the explorer can act on, so a heading target never matched there.
 */
export function snapshotNodes(snapshot: string): SnapshotNode[] {
  return snapshot.split('\n').flatMap((raw) => {
    const match = NODE_LINE.exec(unquoteAriaLine(raw))
    if (!match?.[1]) return []
    let name = match[2] ?? ''
    try {
      name = JSON.parse(`"${name}"`) as string
    } catch {
      // keep the raw text
    }
    return [{ role: match[1], name, disabled: (match[3] ?? '').includes('[disabled]') }]
  })
}

/** Elements matching a target: the acted-on elements first, the snapshot when there are none. */
function elementsFor(after: Observation, target: SpecTarget) {
  const acted = matchingElements(after.elements, target)
  if (acted.length > 0 || target.url !== undefined) return acted
  return matchingElements(snapshotNodes(after.snapshot), target)
}

const numberOf = (text: string) => Number(text.replaceAll(/[,\s]/g, ''))

function firstMatch(text: string, pattern: string): string | undefined {
  const re = textPattern(pattern)
  const regex =
    typeof re === 'string' ? new RegExp(re.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')) : re
  const match = regex.exec(text)
  return match ? (match[1] ?? match[0]) : undefined
}

function check(expectation: SpecExpectation, ctx: ExpectationContext): Check {
  const { after, before, vars } = ctx
  const s = (text: string) => substitute(text, vars)
  if ('textVisible' in expectation) {
    const text = s(expectation.textVisible)
    const passed = contains(after.snapshot, text)
    return {
      passed,
      expected: `"${text}" 표시`,
      actual: passed ? `"${text}" 표시됨` : `"${text}" 없음 (${after.title || after.url})`,
    }
  }
  if ('textHidden' in expectation) {
    const text = s(expectation.textHidden)
    const passed = !contains(after.snapshot, text)
    return {
      passed,
      expected: `"${text}" 표시 안 됨`,
      actual: passed ? `"${text}" 없음` : `"${text}" 표시됨`,
    }
  }
  if ('valueEquals' in expectation) {
    const { target, value } = expectation.valueEquals
    const element = matchingElements(after.elements, target)[target.nth]
    const want = s(value)
    return {
      passed: element?.value === want || (element !== undefined && want === '' && !element.value),
      expected: `${describeTarget(target)} 값 = "${want}"`,
      actual: element ? `값 "${element.value ?? ''}"` : `${describeTarget(target)} 없음`,
    }
  }
  if ('urlMatches' in expectation) {
    const pattern = s(expectation.urlMatches)
    return {
      passed: new RegExp(pattern).test(after.url),
      expected: `URL ~ ${pattern}`,
      actual: `URL ${after.url}`,
    }
  }
  if ('elementState' in expectation) {
    const { target, state } = expectation.elementState
    const element = elementsFor(after, target)[target.nth]
    const actual = element ? (element.disabled ? 'disabled' : 'enabled') : 'absent'
    const passed =
      state === 'present'
        ? element !== undefined
        : state === 'absent'
          ? element === undefined
          : actual === state
    return {
      passed,
      expected: `${describeTarget(target)} ${state}`,
      actual: `${describeTarget(target)} ${element ? `present, ${actual}` : 'absent'}`,
    }
  }
  if ('countEquals' in expectation) {
    const { target, line, count, min } = expectation.countEquals
    const n = target
      ? elementsFor(after, target).length
      : after.snapshot.split('\n').filter((l) => new RegExp(s(line ?? '')).test(l)).length
    const what = target ? describeTarget(target) : `줄 ~ ${line ?? ''}`
    return {
      passed: (count === undefined || n === count) && (min === undefined || n >= min),
      expected: `${what} ${count !== undefined ? `${count}개` : `${min}개 이상`}`,
      // Where the count was taken: a wrong page (a log-in redirect …) explains a 0 at a glance.
      actual: `${what} ${n}개 (${after.url})`,
    }
  }
  if ('noChange' in expectation) {
    const { target, pattern } = expectation.noChange
    if (!before) return { passed: true, expected: '변경 없음', actual: '이전 관찰 없음' }
    const read = (o: Observation) =>
      target
        ? matchingElements(o.elements, target)[target.nth]?.value
        : firstMatch(o.snapshot, s(pattern ?? ''))
    const was = read(before)
    const now = read(after)
    const what = target ? describeTarget(target) : (pattern ?? '')
    return {
      passed: was === now,
      expected: `${what} 그대로 ("${was ?? ''}")`,
      actual: `${what}: "${was ?? ''}" → "${now ?? ''}"`,
    }
  }
  if ('labeledValue' in expectation) {
    const { label, value } = expectation.labeledValue
    const got = labeledValue(after.snapshot, label)
    const want = s(value)
    return {
      passed: got === want,
      expected: `${label} = ${want}`,
      actual: `${label} = ${got ?? '(없음)'}`,
    }
  }
  const { pattern, order } = expectation.ordered
  const regex = new RegExp(s(pattern), 'g')
  const values = [...after.snapshot.matchAll(regex)].map((m) => numberOf(m[1] ?? m[0]))
  const sorted = [...values].sort((a, b) => (order === 'asc' ? a - b : b - a))
  return {
    passed: values.length > 0 && values.every((v, i) => v === sorted[i]),
    expected: `${order === 'asc' ? '오름차순' : '내림차순'} (${pattern})`,
    actual: `${values.join(', ') || '(값 없음)'} (${after.url})`,
  }
}

/** Evaluates expectations; every expectation gives one result (passed or not). */
export function evaluateExpectations(
  expectations: readonly SpecExpectation[],
  ctx: ExpectationContext,
): OracleResult[] {
  return expectations.map((expectation) => {
    const result = check(expectation, ctx)
    return {
      oracle: ctx.kind,
      kind: ctx.kind,
      passed: result.passed,
      expected: result.expected,
      source: ctx.source,
      actual: result.actual,
      deterministic: true,
      environmentError: false,
    }
  })
}

/**
 * §5.3 spec-question: the requirement does not decide this case. When every `acceptedIf`
 * expectation holds, the page accepted an input nobody specified → one failing `spec-question`
 * result; otherwise (rejected, the conservative behaviour) one passing result.
 */
export function evaluateUnspecified(
  acceptedIf: readonly SpecExpectation[],
  title: string,
  ctx: Omit<ExpectationContext, 'kind'>,
): OracleResult {
  const accepted = evaluateExpectations(acceptedIf, { ...ctx, kind: 'specification' }).every(
    (r) => r.passed,
  )
  return {
    oracle: 'spec-question',
    kind: 'specification',
    passed: !accepted,
    expected: `요구사항이 정하지 않은 경우: ${title} — 기획 확인 필요 여부`,
    source: ctx.source,
    actual: accepted ? `받아들여짐 (${ctx.after.url})` : '거부됨',
    deterministic: true,
    environmentError: false,
  }
}
