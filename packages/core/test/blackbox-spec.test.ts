import { describe, expect, it } from 'vitest'
import {
  checksBlockOf,
  describeTarget,
  matchingElements,
  namePatternOf,
  requirementChecksSchema,
  specExpectationSchema,
  substitute,
  unquoteAriaLine,
} from '../src/index.ts'

const doc = (block: string) =>
  [
    '---',
    'id: REQ-900',
    '---',
    '',
    '## 수용 기준',
    '',
    '- AC1: x',
    '',
    '## 블랙박스 검증',
    '',
    '```qa-checks',
    block,
    '```',
    '',
  ].join('\n')

describe('checksBlockOf', () => {
  it('returns the text of the qa-checks fence', () => {
    expect(checksBlockOf(doc('version: 1\nchecks: []'))).toBe('version: 1\nchecks: []\n')
  })

  it('ignores other fences and documents without hints', () => {
    expect(checksBlockOf('```yaml\nversion: 1\n```\n')).toBeUndefined()
    expect(checksBlockOf('no fences here')).toBeUndefined()
  })
})

describe('requirementChecksSchema', () => {
  const scenario = {
    ac: 'AC1',
    technique: 'equivalence-partitioning',
    title: 't',
    act: [{ navigate: '/x' }],
    expect: [{ textVisible: 'ok' }],
  }

  it('accepts scenarios, domains and decision tables with defaults', () => {
    const parsed = requirementChecksSchema.parse({
      version: 1,
      checks: [
        scenario,
        {
          ac: 'AC2',
          technique: 'boundary-value',
          title: 'q',
          field: { role: 'textbox', name: 'Qty' },
          domain: { kind: 'integer', min: 1, max: 99 },
          expect: { valid: [{ textVisible: '{value}개' }] },
        },
        {
          ac: 'AC3',
          technique: 'decision-table',
          title: 'd',
          factors: { a: ['', 'x'] },
          act: [{ click: { role: 'button', name: '{a}' } }],
          rules: [{ when: { a: '' }, expect: [{ urlMatches: '/x$' }] }],
        },
      ],
    })
    expect(parsed.checks[0]).toMatchObject({ setup: [] })
    expect(parsed.checks[1]).toMatchObject({
      submit: [],
      field: { nth: 0 },
      expect: { valid: [{ textVisible: '{value}개' }], below: [], above: [], invalid: [] },
    })
  })

  it('rejects unknown steps, expectations and malformed ids', () => {
    const bad = (check: object) =>
      requirementChecksSchema.safeParse({ version: 1, checks: [{ ...scenario, ...check }] }).success
    expect(bad({})).toBe(true)
    expect(bad({ ac: '1' })).toBe(false)
    expect(bad({ act: [{ teleport: '/x' }] })).toBe(false)
    expect(bad({ act: [] })).toBe(false)
    expect(bad({ act: [{ navigate: 'relative' }] })).toBe(false)
    expect(bad({ expect: [{ textVisible: 'a', textHidden: 'b' }] })).toBe(false)
  })

  it('waitFor: waits for a text with a default timeout of 30 s, at most 5 min', () => {
    const parse = (waitFor: object) =>
      requirementChecksSchema.safeParse({
        version: 1,
        checks: [{ ...scenario, act: [{ waitFor }] }],
      })
    const parsed = parse({ text: '게임 끝' })
    expect(parsed.success && parsed.data.checks[0]).toMatchObject({
      act: [{ waitFor: { text: '게임 끝', timeoutMs: 30_000 } }],
    })
    expect(parse({ text: '게임 끝', timeoutMs: 300_000 }).success).toBe(true)
    expect(parse({ text: '게임 끝', timeoutMs: 300_001 }).success).toBe(false)
    expect(parse({ text: '' }).success).toBe(false)
  })

  it('needs exactly one of target/line for counts and target/pattern for noChange', () => {
    const ok = (e: object) => specExpectationSchema.safeParse(e).success
    expect(ok({ countEquals: { line: '- alert', min: 1 } })).toBe(true)
    expect(ok({ countEquals: { target: { role: 'link' }, count: 2 } })).toBe(true)
    expect(ok({ countEquals: { line: 'x' } })).toBe(false)
    expect(ok({ countEquals: { line: 'x', target: { role: 'link' }, count: 1 } })).toBe(false)
    expect(ok({ noChange: { pattern: '(\\d+)개' } })).toBe(true)
    expect(ok({ noChange: {} })).toBe(false)
  })
})

describe('target helpers', () => {
  const elements = [
    { role: 'link', name: '주문 #3', url: '/orders/3' },
    { role: 'link', name: '주문 #2', url: '/orders/2' },
    { role: 'link', name: '장바구니 (1)', url: '/cart' },
    { role: 'button', name: '주문 #3' },
  ]

  it('matches exact names, /regex/ names and url filters', () => {
    expect(matchingElements(elements, { role: 'link', name: '주문 #3' })).toHaveLength(1)
    expect(matchingElements(elements, { role: 'link', name: '/^주문 #/' })).toHaveLength(2)
    expect(matchingElements(elements, { role: 'link', url: '/orders/\\d' })).toHaveLength(2)
    expect(matchingElements(elements, { role: 'link' })).toHaveLength(3)
    expect(matchingElements(elements, { role: 'link', name: '/장바구니 \\(1\\)/' })).toHaveLength(1)
    expect(matchingElements(elements, { role: 'checkbox' })).toEqual([])
  })

  it('reads /…/flags as a regular expression and anything else as text', () => {
    expect(namePatternOf('/apple/i')).toEqual(/apple/i)
    expect(namePatternOf('a/b')).toBe('a/b')
    expect(namePatternOf('/(/')).toBe('/(/')
  })

  it('substitutes row variables and describes targets', () => {
    expect(substitute('{value}개 {missing}', { value: '7' })).toBe('7개 {missing}')
    expect(describeTarget({ role: 'button', name: '변경', nth: 1 })).toBe('button "변경" #2')
    expect(describeTarget({ role: 'link', url: '/orders/', nth: 0 })).toBe('link (url /orders/)')
  })
})

describe('unquoteAriaLine', () => {
  it('removes the YAML quoting Playwright adds to lines with #', () => {
    expect(unquoteAriaLine(`    - 'link "주문 #4"':`)).toBe('    - link "주문 #4":')
    expect(unquoteAriaLine(`- 'button "It''s #1"'`)).toBe('- button "It\'s #1"')
    expect(unquoteAriaLine('- link "사과"')).toBe('- link "사과"')
    expect(unquoteAriaLine("- text: 'quoted value'")).toBe("- text: 'quoted value'")
  })
})
