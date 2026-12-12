import { clearNuxtState } from '#imports'
import { beforeEach, describe, expect, it } from 'vitest'
import { useCart } from '../../app/composables/useCart'

// Incident regression test (incidents/INC-2026-001.md). Never delete or skip: the Quality Gate checks it.
// Expected values come from the incident's "기대 동작" section and REQ-001 AC4.
describe('INC-2026-001 decimal quantity', () => {
  beforeEach(() => {
    clearNuxtState(['cart-items', 'cart-error'])
  })

  it('@INC-2026-001 [REQ-001:AC4] rejects 2.5 and keeps the previous quantity and total', () => {
    const { setQuantity, items, total, error } = useCart()

    expect(setQuantity('apple', 2.5)).toBe(false)
    expect(items.value.find((item) => item.id === 'apple')?.quantity).toBe(2)
    expect(total.value).toBe(5000)
    expect(error.value).toBe('수량은 정수여야 합니다')
  })
})
