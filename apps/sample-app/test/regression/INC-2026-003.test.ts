import { clearNuxtState } from '#imports'
import { beforeEach, describe, expect, it } from 'vitest'
import { useCart } from '../../app/composables/useCart'

describe('@INC-2026-003 AC1: 장바구니에 없는 상품의 수량 변경은 false를 반환한다', () => {
  beforeEach(() => {
    clearNuxtState(['cart-items', 'cart-error'])
  })

  it('@INC-2026-003 AC1: 장바구니에 없는 상품의 수량 변경은 false를 반환한다', () => {
    const { setQuantity } = useCart()

    expect(setQuantity('banana', 3)).toBe(false)
  })
})

describe('@INC-2026-003 AC2: 장바구니 항목과 합계(5,000원)는 바뀌지 않는다', () => {
  beforeEach(() => {
    clearNuxtState(['cart-items', 'cart-error'])
  })

  it('@INC-2026-003 AC2: 장바구니 항목과 합계(5,000원)는 바뀌지 않는다', () => {
    const { setQuantity, items, total } = useCart()

    expect(setQuantity('banana', 3)).toBe(false)
    expect(items.value.map((item) => item.id)).toEqual(['apple', 'pear'])
    expect(total.value).toBe(5000)
  })
})
