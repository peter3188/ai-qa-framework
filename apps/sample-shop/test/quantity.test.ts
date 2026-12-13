import { describe, expect, it } from 'vitest'
import { MAX_QUANTITY, MIN_QUANTITY, QUANTITY_MESSAGES, validateQuantity } from '../shared/quantity'

// Test design (REQ-008 AC2): equivalence partitions + boundary values
// | partition      | inputs                         | expected     |
// | valid integer  | 1, '50', 99, ' 7 '             | ok           |
// | below minimum  | 0, '-1'                        | below-min    |
// | above maximum  | 100, '1000'                    | above-max    |
// | not an integer | 1.5, '1.5', 'abc', '', ' ', NaN | not-integer  |
describe('validateQuantity', () => {
  it.each([MIN_QUANTITY, 50, MAX_QUANTITY])('[REQ-008:AC2] accepts %s', (input) => {
    expect(validateQuantity(input)).toEqual({ ok: true, value: input })
  })

  it('[REQ-008:AC2] reads text from the quantity field, trimmed', () => {
    expect(validateQuantity('50')).toEqual({ ok: true, value: 50 })
    expect(validateQuantity(' 7 ')).toEqual({ ok: true, value: 7 })
  })

  it.each([0, -1, '0', '-1'])('[REQ-008:AC2] rejects %s as below the minimum', (input) => {
    expect(validateQuantity(input)).toEqual({ ok: false, error: 'below-min' })
  })

  it.each([100, '1000'])('[REQ-008:AC2] rejects %s as above the maximum', (input) => {
    expect(validateQuantity(input)).toEqual({ ok: false, error: 'above-max' })
  })

  it.each([1.5, '1.5', 'abc', '', ' ', Number.NaN, Number.POSITIVE_INFINITY])(
    '[REQ-008:AC2] rejects %s as not an integer',
    (input) => {
      expect(validateQuantity(input)).toEqual({ ok: false, error: 'not-integer' })
    },
  )

  it('[REQ-008:AC2] has the messages of the requirement', () => {
    expect(QUANTITY_MESSAGES).toEqual({
      'below-min': '수량은 1 이상이어야 합니다',
      'above-max': '수량은 99 이하여야 합니다',
      'not-integer': '수량은 정수여야 합니다',
    })
  })
})
