import { describe, expect, it } from 'vitest'
import { CartLine, QUANTITY_ERRORS, validateQuantity } from '../src/quantity.ts'

// REQ-001. Expected values come from requirements/REQ-001.md, not from the implementation.
describe('validateQuantity', () => {
  it('[REQ-001:AC1] accepts the bounds 1 and 99', () => {
    expect(validateQuantity('1')).toEqual({ ok: true, value: 1 })
    expect(validateQuantity('99')).toEqual({ ok: true, value: 99 })
  })

  it('[REQ-001:AC1] accepts values inside the range, trimmed, and 2.0 as 2', () => {
    expect(validateQuantity('50')).toEqual({ ok: true, value: 50 })
    expect(validateQuantity(' 7 ')).toEqual({ ok: true, value: 7 })
    expect(validateQuantity('2.0')).toEqual({ ok: true, value: 2 })
  })

  it('[REQ-001:AC2] rejects values below 1', () => {
    expect(validateQuantity('0')).toEqual({ ok: false, error: 'belowMin' })
    expect(validateQuantity('-5')).toEqual({ ok: false, error: 'belowMin' })
    expect(QUANTITY_ERRORS.belowMin).toBe('수량은 1 이상이어야 합니다')
  })

  it('[REQ-001:AC3] rejects values above 99', () => {
    expect(validateQuantity('100')).toEqual({ ok: false, error: 'aboveMax' })
    expect(validateQuantity('99999999999999999999')).toEqual({ ok: false, error: 'aboveMax' })
    expect(QUANTITY_ERRORS.aboveMax).toBe('수량은 99 이하여야 합니다')
  })

  it.each(['1.5', 'abc', '', '  ', '1e-1', '12abc', '0x10'])(
    '[REQ-001:AC4] rejects %j as not an integer',
    (input) => {
      expect(validateQuantity(input)).toEqual({ ok: false, error: 'notInteger' })
    },
  )

  it('[REQ-001:AC4] uses the required message', () => {
    expect(QUANTITY_ERRORS.notInteger).toBe('수량은 정수여야 합니다')
  })
})

describe('CartLine', () => {
  it.each([
    ['0', QUANTITY_ERRORS.belowMin],
    ['100', QUANTITY_ERRORS.aboveMax],
    ['1.5', QUANTITY_ERRORS.notInteger],
  ])(
    '[REQ-001:AC2] [REQ-001:AC3] [REQ-001:AC4] %s keeps the quantity and shows the error',
    (input, message) => {
      const line = new CartLine(3)
      line.change(input)
      expect(line.quantity).toBe(3)
      expect(line.error).toBe(message)
    },
  )

  it('[REQ-001:AC5] a valid value clears the error', () => {
    const line = new CartLine()
    line.change('0')
    expect(line.error).toBe(QUANTITY_ERRORS.belowMin)
    line.change('12')
    expect(line.quantity).toBe(12)
    expect(line.error).toBeNull()
  })

  it('starts at the minimum quantity without an error', () => {
    const line = new CartLine()
    expect(line.quantity).toBe(1)
    expect(line.error).toBeNull()
  })
})
