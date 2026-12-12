import { clearNuxtState } from '#imports'
import { beforeEach, describe, expect, it } from 'vitest'
import { useCart } from '../../app/composables/useCart'

// Test design (REQ-001 + REQ-002): state transitions of the cart
// | from              | action             | to                                   |
// | seed (total 5000) | apple → 3          | total 6000, no error                 |
// | seed              | apple → 0          | unchanged, below-min message          |
// | error shown       | apple → 5 (valid)  | total 8000, error cleared             |
describe('useCart', () => {
  beforeEach(() => {
    clearNuxtState(['cart-items', 'cart-error'])
  })

  it('[REQ-004:AC1] [REQ-002:AC2] starts from the seed items', () => {
    const { items, total, error } = useCart()

    expect(items.value.map((item) => item.id)).toEqual(['apple', 'pear'])
    expect(total.value).toBe(5000)
    expect(error.value).toBeNull()
  })

  it('[REQ-001:AC1] [REQ-002:AC2] accepts a valid quantity and updates the total', () => {
    const { setQuantity, total, error } = useCart()

    expect(setQuantity('apple', 3)).toBe(true)
    expect(total.value).toBe(6000)
    expect(error.value).toBeNull()
  })

  it('[REQ-001:AC2] rejects 0 and keeps the previous quantity', () => {
    const { setQuantity, items, error } = useCart()

    expect(setQuantity('apple', 0)).toBe(false)
    expect(items.value.find((item) => item.id === 'apple')?.quantity).toBe(2)
    expect(error.value).toBe('수량은 1 이상이어야 합니다')
  })

  it('[REQ-001:AC3] [REQ-001:AC5] clears the error after a valid change', () => {
    const { setQuantity, error, total } = useCart()

    setQuantity('apple', 100)
    expect(error.value).toBe('수량은 99 이하여야 합니다')

    setQuantity('apple', 5)
    expect(error.value).toBeNull()
    expect(total.value).toBe(8000)
  })

  it('[REQ-004:AC2] only changes the targeted item', () => {
    const { setQuantity, items } = useCart()

    setQuantity('pear', 4)
    expect(items.value.map((item) => item.quantity)).toEqual([2, 4])
  })
})
