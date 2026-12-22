import { requirementChecksSchema } from '@aqf/core'
import { describe, expect, it } from 'vitest'
import {
  allPairs,
  bindSteps,
  describeStep,
  domainOfConstraints,
  expandChecks,
  integerValues,
  lengthValues,
  renderDesignMarkdown,
} from '../src/index.ts'

describe('integerValues (equivalence classes + boundaries)', () => {
  it('covers both sides of both boundaries and non-integers', () => {
    const values = integerValues(1, 99)
    const of = (cls: string) => values.filter((v) => v.inputClass === cls).map((v) => v.value)
    expect(of('below')).toEqual(['0', '-9'])
    expect(of('valid')).toEqual(['1', '2', '50', '98', '99'])
    expect(of('above')).toEqual(['100', '991'])
    expect(of('invalid')).toEqual(['1.5', 'abc', ''])
    expect(values.find((v) => v.value === '0')?.note).toBe('min-1')
    expect(values.find((v) => v.value === '99')?.note).toBe('max')
  })

  it('does not repeat values of a tiny range', () => {
    const valid = integerValues(1, 2).filter((v) => v.inputClass === 'valid')
    expect(valid.map((v) => v.value)).toEqual(['1', '2'])
  })
})

describe('lengthValues', () => {
  it('generates min-1, min, middle, max and max+1 lengths', () => {
    const values = lengthValues(1, 20)
    expect(values.map((v) => [v.inputClass, v.value.length])).toEqual([
      ['below', 0],
      ['valid', 1],
      ['valid', 11],
      ['valid', 20],
      ['above', 21],
    ])
    expect(lengthValues(0, 3).some((v) => v.inputClass === 'below')).toBe(false)
  })
})

describe('domainOfConstraints (html attributes)', () => {
  it('turns min/max into an integer range and maxlength into a length range', () => {
    expect(domainOfConstraints({ required: false, min: 1, max: 99 })).toEqual({
      kind: 'integer',
      min: 1,
      max: 99,
    })
    expect(domainOfConstraints({ required: true, maxLength: 20 })).toEqual({
      kind: 'length',
      min: 1,
      max: 20,
    })
    expect(domainOfConstraints({ required: false, min: 0, max: 1, step: 0.5 })).toBeUndefined()
    expect(domainOfConstraints({ required: false })).toBeUndefined()
    expect(domainOfConstraints(undefined)).toBeUndefined()
  })
})

describe('allPairs (pairwise)', () => {
  const pairsOf = (rows: Record<string, string>[], factors: Record<string, string[]>) => {
    const names = Object.keys(factors)
    const missing: string[] = []
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const a = names[i] as string
        const b = names[j] as string
        for (const va of factors[a] ?? []) {
          for (const vb of factors[b] ?? []) {
            if (!rows.some((r) => r[a] === va && r[b] === vb)) missing.push(`${a}=${va},${b}=${vb}`)
          }
        }
      }
    }
    return missing
  }

  it('covers every pair with fewer rows than the full table', () => {
    const factors = { a: ['0', '1'], b: ['0', '1'], c: ['0', '1'], d: ['x', 'y', 'z'] }
    const rows = allPairs(factors)
    expect(pairsOf(rows, factors)).toEqual([])
    expect(rows.length).toBeLessThan(24)
    expect(allPairs(factors)).toEqual(rows) // deterministic
  })

  it('keeps the full table for one or two factors', () => {
    expect(allPairs({ a: ['1', '2'], b: ['x', 'y'] })).toHaveLength(4)
    expect(allPairs({})).toEqual([])
  })
})

describe('expandChecks', () => {
  const spec = requirementChecksSchema.parse({
    version: 1,
    checks: [
      {
        ac: 'AC2',
        technique: 'boundary-value',
        title: '수량',
        setup: [{ navigate: '/cart' }],
        field: { role: 'textbox', name: 'Qty' },
        domain: { kind: 'integer', min: 1, max: 99 },
        submit: [{ click: { role: 'button', name: 'Change' } }],
        expect: {
          valid: [{ textVisible: '{value}개' }],
          above: [{ textVisible: '99 이하' }],
        },
        consistency: { valid: { afterReload: [{ textVisible: '{value}개' }] } },
      },
      {
        ac: 'AC1',
        technique: 'decision-table',
        title: '필수 항목',
        factors: { name: ['', 'kim'], pay: ['', 'card'] },
        act: [
          { fill: { target: { role: 'textbox', name: 'Name' }, value: '{name}' } },
          { click: { role: 'radio', name: '{pay}' } },
          { click: { role: 'button', name: 'Pay' } },
        ],
        rules: [
          { when: { name: '' }, expect: [{ urlMatches: '/checkout$' }] },
          { when: { name: 'kim', pay: 'card' }, expect: [{ urlMatches: '/orders/\\d+$' }] },
        ],
      },
      {
        ac: 'AC3',
        technique: 'equivalence-partitioning',
        title: '소문자 쿠폰',
        act: [{ navigate: '/c' }],
        unspecified: { acceptedIf: [{ textHidden: 'x' }] },
      },
      {
        ac: 'AC4',
        technique: 'boundary-value',
        title: 'html',
        field: { role: 'textbox', name: 'Name' },
        domain: { kind: 'html' },
        expect: { valid: [{ urlMatches: '/x' }] },
      },
    ],
  })

  it('generates boundary rows only for classes the criterion decides', () => {
    const rows = expandChecks('REQ-008', spec).filter((r) => r.ac === 'AC2')
    expect(rows.map((r) => r.inputClass)).toEqual([
      'valid',
      'valid',
      'valid',
      'valid',
      'valid',
      'above',
      'above',
    ])
    const max = rows.find((r) => r.vars.value === '99')
    expect(max).toMatchObject({
      id: 'REQ-008:AC2#b7',
      setup: [{ navigate: '/cart' }],
      act: [
        { fill: { target: { role: 'textbox', name: 'Qty', nth: 0 }, value: '{value}' } },
        { click: { role: 'button', name: 'Change', nth: 0 } },
      ],
      consistency: { afterReload: [{ textVisible: '{value}개' }] },
    })
    expect(rows.find((r) => r.vars.value === '100')?.consistency).toBeUndefined()
  })

  it('reduces decision tables to pairs and skips rows no rule decides', () => {
    const rows = expandChecks('REQ-009', spec).filter((r) => r.ac === 'AC1')
    expect(rows.map((r) => r.vars)).toEqual([
      { name: '', pay: '' },
      { name: '', pay: 'card' },
      { name: 'kim', pay: 'card' },
    ])
    // Steps whose placeholders are empty are dropped (no radio click without a payment).
    expect(rows[0]?.act).toEqual([{ click: { role: 'button', name: 'Pay', nth: 0 } }])
    expect(rows[2]?.expect).toEqual([{ urlMatches: '/orders/\\d+$' }])
    expect(rows[0]?.input).toBe('name=(빈 값), pay=(빈 값)')
  })

  it('keeps unspecified cases and reads html domains from the live constraints', () => {
    const rows = expandChecks('REQ-009', spec)
    expect(rows.find((r) => r.ac === 'AC3')?.unspecified).toEqual({
      acceptedIf: [{ textHidden: 'x' }],
    })
    expect(rows.filter((r) => r.ac === 'AC4')).toEqual([])
    const html = expandChecks('REQ-009', spec, new Map([[3, { required: true, maxLength: 2 }]]))
    expect(html.filter((r) => r.ac === 'AC4').map((r) => r.vars.value)).toEqual(['a', 'aa'])
  })

  it('renders the design table before running it', () => {
    const markdown = renderDesignMarkdown(expandChecks('REQ-008', spec))
    expect(markdown).toContain(
      '| REQ-008:AC2#b7 | REQ-008:AC2 | boundary-value | 수량 — max | "99" | textVisible, 새로고침 후 유지 |',
    )
    expect(markdown).toContain('명세 없음 → 받아들이면 기획 확인')
  })
})

describe('steps', () => {
  it('binds variables and describes steps for reproduction', () => {
    const steps = bindSteps(
      [
        { fill: { target: { role: 'textbox', name: 'Q', nth: 0 }, value: '{v}' } },
        { press: 'Enter' },
      ],
      { v: '' },
    )
    expect(steps).toEqual([{ press: 'Enter' }])
    expect(
      describeStep(
        { fill: { target: { role: 'textbox', name: 'Q', nth: 0 }, value: '{v}' } },
        { v: '100' },
      ),
    ).toBe('textbox "Q" 에 "100" 입력')
    expect(describeStep({ clickTwice: { role: 'button', name: '결제하기', nth: 0 } })).toBe(
      'button "결제하기" 연속 두 번 클릭',
    )
    expect(describeStep({ navigate: '/cart' })).toBe('/cart 로 이동')
    expect(describeStep({ reload: true })).toBe('새로고침')
    expect(describeStep({ back: true })).toBe('뒤로 가기')
    expect(describeStep({ waitFor: { text: '게임 끝', timeoutMs: 75_000 } })).toBe(
      '"게임 끝" 이(가) 보일 때까지 최대 75초 대기',
    )
  })
})
