import { describe, expect, it } from 'vitest'
import { COUPONS, findCoupon, formatWon, priceOrder, shippingFee } from '../shared/money'

// Test design (REQ-008 AC3, REQ-009 AC2–AC3)
// | technique  | input (goods)                         | expected                          |
// | BVA        | 0, 29,999, 30,000, 30,001             | fee 0, 3,000, 0, 0                |
// | BVA coupon | WELCOME10 at 10,000 / 50,000 / 60,000 | 1,000 / 5,000 (cap) / 5,000       |
// | BVA coupon | SAVE3000 at 19,999 / 20,000           | 0 / 3,000                         |
// | EP code    | ' WELCOME10 ', 'welcome10', 'NOPE'     | found / not found / not found     |
describe('formatWon', () => {
  it('[REQ-008:AC3] formats amounts with thousands separators and 원', () => {
    expect(formatWon(0)).toBe('0원')
    expect(formatWon(12000)).toBe('12,000원')
    expect(formatWon(1234567)).toBe('1,234,567원')
  })
})

describe('shippingFee', () => {
  it.each([
    [0, 0],
    [1, 3000],
    [29_999, 3000],
    [30_000, 0],
    [30_001, 0],
  ])('[REQ-009:AC2] goods %i → shipping %i', (subtotal, fee) => {
    expect(shippingFee(subtotal)).toBe(fee)
  })
})

describe('coupons', () => {
  const welcome = findCoupon('WELCOME10')
  const save = findCoupon('SAVE3000')

  it('[REQ-009:AC3] WELCOME10 takes 10% off, at most 5,000원', () => {
    expect(welcome?.discount(10_000)).toBe(1_000)
    expect(welcome?.discount(12_345)).toBe(1_234)
    expect(welcome?.discount(50_000)).toBe(5_000)
    expect(welcome?.discount(60_000)).toBe(5_000)
  })

  it('[REQ-009:AC3] SAVE3000 takes 3,000원 off from 20,000원 of goods', () => {
    expect(save?.discount(19_999)).toBe(0)
    expect(save?.discount(20_000)).toBe(3_000)
  })

  it('[REQ-009:AC3] codes match exactly after trimming; unknown codes are not found', () => {
    expect(findCoupon(' WELCOME10 ')?.code).toBe('WELCOME10')
    expect(findCoupon('welcome10')).toBeUndefined()
    expect(findCoupon('NOPE')).toBeUndefined()
    expect(COUPONS.map((c) => c.code)).toEqual(['WELCOME10', 'SAVE3000'])
  })
})

describe('priceOrder', () => {
  it('[REQ-008:AC3] sums price × quantity and adds shipping below 30,000원', () => {
    expect(
      priceOrder([
        { price: 3000, quantity: 2 },
        { price: 2500, quantity: 1 },
      ]),
    ).toEqual({
      subtotal: 8500,
      discount: 0,
      shipping: 3000,
      total: 11500,
    })
  })

  it('[REQ-009:AC2] shipping is decided on the goods before the discount', () => {
    const welcome = findCoupon('WELCOME10')
    expect(priceOrder([{ price: 30_000, quantity: 1 }], welcome ? [welcome] : [])).toEqual({
      subtotal: 30_000,
      discount: 3_000,
      shipping: 0,
      total: 27_000,
    })
  })

  it('[REQ-009:AC3] a discount never exceeds the goods', () => {
    const always = { code: 'X', label: 'x', discount: () => 99_999 }
    expect(priceOrder([{ price: 1000, quantity: 1 }], [always])).toEqual({
      subtotal: 1000,
      discount: 1000,
      shipping: 3000,
      total: 3000,
    })
  })

  it('[REQ-008:AC3] an empty cart costs nothing', () => {
    expect(priceOrder([])).toEqual({ subtotal: 0, discount: 0, shipping: 0, total: 0 })
  })
})
