import { describe, expect, it } from 'vitest'
import { canCancel, validateCheckout } from '../shared/orders'

const valid = { recipient: '홍길동', address: '서울시 중구', payment: 'card' }

// Test design (REQ-009 AC1, REQ-010 AC2–AC3)
// | technique | field / state | inputs                              | expected                 |
// | BVA       | recipient     | '', 1 char, 20 chars, 21 chars       | error, ok, ok, error     |
// | EP        | address       | '', '  ', text                       | error, error, ok         |
// | EP        | payment       | '', 'cash', card, transfer           | error, error, ok, ok     |
// | state     | order status  | paid, shipping, cancelled            | cancel: yes, no, no      |
describe('validateCheckout', () => {
  it('[REQ-009:AC1] accepts a complete form', () => {
    expect(validateCheckout(valid)).toEqual({})
    expect(validateCheckout({ ...valid, payment: 'transfer' })).toEqual({})
  })

  it('[REQ-009:AC1] the recipient is required and at most 20 characters', () => {
    expect(validateCheckout({ ...valid, recipient: ' ' })).toEqual({
      recipient: '받는 사람을 입력해 주세요',
    })
    expect(validateCheckout({ ...valid, recipient: '가' })).toEqual({})
    expect(validateCheckout({ ...valid, recipient: '가'.repeat(20) })).toEqual({})
    expect(validateCheckout({ ...valid, recipient: '가'.repeat(21) })).toEqual({
      recipient: '받는 사람은 20자 이하로 입력해 주세요',
    })
  })

  it('[REQ-009:AC1] the address and a known payment method are required', () => {
    expect(validateCheckout({ recipient: '', address: '  ', payment: 'cash' })).toEqual({
      recipient: '받는 사람을 입력해 주세요',
      address: '주소를 입력해 주세요',
      payment: '결제 수단을 선택해 주세요',
    })
    expect(validateCheckout({ ...valid, payment: '' }).payment).toBe('결제 수단을 선택해 주세요')
    expect(validateCheckout({ ...valid, payment: 'toString' }).payment).toBeDefined()
  })
})

describe('canCancel', () => {
  it('[REQ-010:AC2] a paid order can be cancelled', () => {
    expect(canCancel('paid')).toBe(true)
  })

  it('[REQ-010:AC3] a shipping or cancelled order cannot', () => {
    expect(canCancel('shipping')).toBe(false)
    expect(canCancel('cancelled')).toBe(false)
  })
})
