import { clearNuxtState } from '#imports'
import { beforeEach, describe, expect, it } from 'vitest'
import { useCart } from '../../app/composables/useCart'

// Incident regression test (incidents/INC-2026-002.md). Never delete or skip: the Quality Gate checks it.
describe('INC-2026-002 stale error message', () => {
  beforeEach(() => {
    clearNuxtState(['cart-items', 'cart-error'])
  })

  it('@INC-2026-002 [REQ-001:AC5] clears the error when a valid quantity follows an invalid one', () => {
    const { setQuantity, total, error } = useCart()

    setQuantity('apple', 0)
    expect(error.value).toBe('수량은 1 이상이어야 합니다')

    expect(setQuantity('apple', 3)).toBe(true)
    expect(error.value).toBeNull()
    expect(total.value).toBe(6000)
  })
})
