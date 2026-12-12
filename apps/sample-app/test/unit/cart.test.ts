import { describe, expect, it } from 'vitest'
import {
  cartTotal,
  formatKrw,
  lineTotal,
  MAX_QUANTITY,
  MIN_QUANTITY,
  validateQuantity,
  type CartItem,
} from '../../app/utils/cart'

// Test design (REQ-001): equivalence partitions + boundary values
// | partition        | inputs           | expected     |
// | valid integer    | 1, 50, 99        | ok           |
// | below minimum    | 0, -1            | below-min    |
// | above maximum    | 100, 1000        | above-max    |
// | not an integer   | 1.5, NaN, ∞      | not-integer  |
describe('validateQuantity', () => {
  it.each([MIN_QUANTITY, 50, MAX_QUANTITY])('[REQ-001:AC1] accepts %s', (input) => {
    expect(validateQuantity(input)).toEqual({ ok: true, value: input })
  })

  it.each([0, -1])('[REQ-001:AC2] rejects %s as below-min', (input) => {
    expect(validateQuantity(input)).toEqual({ ok: false, reason: 'below-min' })
  })

  it.each([100, 1000])('[REQ-001:AC3] rejects %s as above-max', (input) => {
    expect(validateQuantity(input)).toEqual({ ok: false, reason: 'above-max' })
  })

  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    '[REQ-001:AC4] rejects %s as not-integer',
    (input) => {
      expect(validateQuantity(input)).toEqual({ ok: false, reason: 'not-integer' })
    },
  )
})

describe('cart totals', () => {
  const items: CartItem[] = [
    { id: 'a', name: 'A', unitPrice: 1000, quantity: 3 },
    { id: 'b', name: 'B', unitPrice: 250, quantity: 2 },
  ]

  it('[REQ-002:AC1] line total is unit price × quantity', () => {
    expect(lineTotal(items[0]!)).toBe(3000)
  })

  it('[REQ-002:AC2] cart total is the sum of line totals', () => {
    expect(cartTotal(items)).toBe(3500)
  })

  it('[REQ-002:AC2] empty cart totals 0', () => {
    expect(cartTotal([])).toBe(0)
  })

  it('[REQ-002:AC3] formats KRW with thousands separators', () => {
    expect(formatKrw(3500)).toBe('3,500원')
  })
})

describe('DEMO (not for merge)', () => {
  it('[REQ-002:AC2] fails on purpose', () => {
    expect(cartTotal([])).toBe(1)
  })

  it.skip('is skipped without an issue link', () => {})
})
