import type { Observation, SpecExpectation } from '@aqf/core'
import { describe, expect, it } from 'vitest'
import {
  evaluateExpectations,
  evaluateUnspecified,
  labeledValue,
  lineText,
  verdictOf,
} from '../src/index.ts'

const CART = [
  '- heading "장바구니" [level=1]',
  '- textbox "사과 수량": "3"',
  '- button "변경"',
  '- text: 3개',
  '- alert: 수량은 99 이하여야 합니다',
  '- term: 상품 합계',
  '- definition: 9,000원',
  '- term: 할인',
  '- definition: 0원',
].join('\n')

function page(snapshot: string, url = 'http://shop/cart', value = '3'): Observation {
  return {
    url,
    title: 'shop',
    snapshot,
    elements: [
      { ref: 'e1', role: 'textbox', name: '사과 수량', disabled: false, value },
      { ref: 'e2', role: 'button', name: '변경', disabled: false },
      { ref: 'e3', role: 'link', name: '주문 #3', disabled: false, url: '/orders/3' },
      { ref: 'e4', role: 'link', name: '주문 #2', disabled: false, url: '/orders/2' },
    ],
    events: [],
  }
}

const ctx = (after: Observation, before: Observation | null = null, vars = {}) => ({
  before,
  after,
  vars,
  source: 'REQ-008:AC2',
  kind: 'specification' as const,
})

const one = (
  e: SpecExpectation,
  after = page(CART),
  before: Observation | null = null,
  vars = {},
) => evaluateExpectations([e], ctx(after, before, vars))[0]

describe('evaluateExpectations', () => {
  it('textVisible / textHidden with text, regex and {value}', () => {
    expect(one({ textVisible: '수량은 99 이하여야 합니다' })?.passed).toBe(true)
    expect(
      one({ textVisible: '/(?:^|\\D){value}개/' }, page(CART), null, { value: '3' })?.passed,
    ).toBe(true)
    expect(
      one({ textVisible: '/(?:^|\\D){value}개/' }, page(CART), null, { value: '13' })?.passed,
    ).toBe(false)
    expect(one({ textHidden: '취소됨' })?.passed).toBe(true)
    const shown = one({ textHidden: '3개' })
    expect(shown).toMatchObject({
      passed: false,
      actual: '"3개" 표시됨',
      oracle: 'specification',
      source: 'REQ-008:AC2',
      deterministic: true,
    })
  })

  it('valueEquals, urlMatches, elementState and countEquals', () => {
    const qty = { role: 'textbox', name: '사과 수량', nth: 0 }
    expect(one({ valueEquals: { target: qty, value: '3' } })?.passed).toBe(true)
    expect(one({ valueEquals: { target: qty, value: '4' } })).toMatchObject({
      passed: false,
      actual: '값 "3"',
    })
    expect(one({ urlMatches: '/cart$' })?.passed).toBe(true)
    expect(one({ urlMatches: '/orders/\\d+$' })?.passed).toBe(false)
    const cancel = { role: 'button', name: '주문 취소', nth: 0 }
    expect(one({ elementState: { target: cancel, state: 'absent' } })?.passed).toBe(true)
    expect(one({ elementState: { target: cancel, state: 'present' } })?.passed).toBe(false)
    expect(
      one({ elementState: { target: { ...cancel, name: '변경' }, state: 'enabled' } })?.passed,
    ).toBe(true)
    const orders = { role: 'link', url: '/orders/\\d', nth: 0 }
    expect(one({ countEquals: { target: orders, count: 2 } })?.passed).toBe(true)
    expect(one({ countEquals: { target: orders, count: 3 } })).toMatchObject({
      passed: false,
      actual: 'link (url /orders/\\d) 2개 (http://shop/cart)',
    })
    expect(one({ countEquals: { line: '- alert', min: 1 } })?.passed).toBe(true)
    expect(one({ countEquals: { line: '- alert', min: 2 } })?.passed).toBe(false)
  })

  it('counts and finds targets the explorer cannot act on (headings …) from the snapshot', () => {
    const list = [
      '- heading "내 예약" [level=1]',
      '- list:',
      '  - listitem:',
      '    - heading "예약 R-1" [level=2]',
      '  - listitem:',
      '    - heading "예약 R-2" [level=2]',
      '    - heading "예약 \\"R-3\\"" [level=2]',
      '- button "로그인" [disabled]',
    ].join('\n')
    const reservations = { role: 'heading', name: '/^예약 R-\\d+$/', nth: 0 }
    expect(one({ countEquals: { target: reservations, count: 2 } }, page(list))?.passed).toBe(true)
    expect(one({ countEquals: { target: reservations, count: 1 } }, page(list))).toMatchObject({
      passed: false,
      actual: 'heading "/^예약 R-\\d+$/" 2개 (http://shop/cart)',
    })
    expect(
      one(
        { countEquals: { target: { role: 'heading', name: '예약 "R-3"', nth: 0 }, count: 1 } },
        page(list),
      )?.passed,
    ).toBe(true)
    const title = { role: 'heading', name: '내 예약', nth: 0 }
    expect(one({ elementState: { target: title, state: 'present' } }, page(list))?.passed).toBe(
      true,
    )
    expect(one({ elementState: { target: title, state: 'absent' } }, page(CART))?.passed).toBe(true)
    // Not among the observed elements either: the state comes from the snapshot's [disabled].
    const login = { role: 'button', name: '로그인', nth: 0 }
    expect(one({ elementState: { target: login, state: 'disabled' } }, page(list))?.passed).toBe(
      true,
    )
  })

  it('noChange compares the page before and after the step under test', () => {
    const before = page(CART.replace('3개', '5개'))
    expect(one({ noChange: { pattern: '/(\\d+)개/' } }, page(CART), page(CART))?.passed).toBe(true)
    expect(one({ noChange: { pattern: '/(\\d+)개/' } }, page(CART), before)).toMatchObject({
      passed: false,
      actual: '/(\\d+)개/: "5" → "3"',
    })
    const field = { role: 'textbox', name: '사과 수량', nth: 0 }
    expect(
      one({ noChange: { target: field } }, page(CART, undefined, '100'), page(CART))?.passed,
    ).toBe(false)
    expect(one({ noChange: { target: field } }, page(CART), null)?.passed).toBe(true)
  })

  it('labeledValue reads the definition next to a term', () => {
    expect(labeledValue(CART, '상품 합계')).toBe('9,000원')
    expect(labeledValue(CART, '배송비')).toBeUndefined()
    expect(one({ labeledValue: { label: '할인', value: '0원' } })?.passed).toBe(true)
    expect(one({ labeledValue: { label: '할인', value: '3,000원' } })).toMatchObject({
      passed: false,
      actual: '할인 = 0원',
    })
    expect(lineText('- link "사과"')).toBe('사과')
    expect(lineText(`- 'link "주문 #4"':`)).toBe('주문 #4')
    expect(lineText('- text: "— 3,000원"')).toBe('— 3,000원')
  })

  it('ordered checks the numbers in page order', () => {
    const list = ['- link "a"', '- text: — 2,500원', '- link "b"', '- text: — 12,000원'].join('\n')
    expect(one({ ordered: { pattern: '([\\d,]+)원', order: 'asc' } }, page(list))?.passed).toBe(
      true,
    )
    expect(one({ ordered: { pattern: '([\\d,]+)원', order: 'desc' } }, page(list))).toMatchObject({
      passed: false,
      actual: '2500, 12000 (http://shop/cart)',
    })
    expect(
      one({ ordered: { pattern: '([\\d,]+)원', order: 'asc' } }, page('- text: none'))?.passed,
    ).toBe(false)
  })

  it('consistency results carry their own oracle name', () => {
    const [result] = evaluateExpectations([{ textVisible: '3개' }], {
      ...ctx(page(CART)),
      kind: 'consistency',
    })
    expect(result).toMatchObject({ oracle: 'consistency', kind: 'consistency', passed: true })
  })
})

describe('evaluateUnspecified', () => {
  const base = { before: null, vars: {}, source: 'REQ-009' }

  it('asks the planner when an unspecified input was accepted', () => {
    const accepted = evaluateUnspecified(
      [{ textHidden: '사용할 수 없는 쿠폰입니다' }],
      '소문자 쿠폰',
      { ...base, after: page(CART) },
    )
    expect(accepted).toMatchObject({ oracle: 'spec-question', passed: false })
    expect(verdictOf(accepted, { attempts: 3, reproduced: 3 })).toBe('spec-question')
  })

  it('stays quiet when the page rejected it', () => {
    const rejected = evaluateUnspecified([{ textHidden: '수량은 99' }], 'x', {
      ...base,
      after: page(CART),
    })
    expect(rejected.passed).toBe(true)
    expect(verdictOf(rejected)).toBe('pass')
  })
})

describe('verdictOf for specification results (ADR-025)', () => {
  const failed = one({ textVisible: '없는 문구' }) as NonNullable<ReturnType<typeof one>>

  it('confirms only a deterministic failure that every replay reproduced', () => {
    expect(verdictOf(failed, { attempts: 3, reproduced: 3 })).toBe('confirmed')
    expect(verdictOf(failed, { attempts: 3, reproduced: 2 })).toBe('suspected')
    expect(verdictOf(failed)).toBe('suspected')
    expect(verdictOf({ ...failed, source: '기획서' }, { attempts: 3, reproduced: 3 })).toBe(
      'suspected',
    )
  })
})
