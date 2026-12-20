import { beforeEach, describe, expect, it } from 'vitest'
import { ShopStore } from '../server/lib/store'

const form = { recipient: '홍길동', address: '서울시 중구', payment: 'card' }

describe('ShopStore', () => {
  let store: ShopStore
  beforeEach(() => {
    store = new ShopStore()
    store.now = () => new Date('2026-12-10T00:00:00.000Z')
  })

  describe('login', () => {
    it('[REQ-006:AC1] logs in with the right id and password', () => {
      expect(store.login('s1', ' demo ', 'demo1234')?.name).toBe('데모 사용자')
      expect(store.user('s1')?.id).toBe('demo')
      expect(store.user('s2')).toBeUndefined()
    })

    it('[REQ-006:AC2] refuses a wrong password or an unknown id', () => {
      expect(store.login('s1', 'demo', 'wrong')).toBeUndefined()
      expect(store.login('s1', 'nobody', 'demo1234')).toBeUndefined()
      expect(store.user('s1')).toBeUndefined()
    })

    it('[REQ-006:AC3] logout forgets the user but keeps the cart', () => {
      store.login('s1', 'demo', 'demo1234')
      store.addToCart('s1', 1)
      store.logout('s1')
      expect(store.user('s1')).toBeUndefined()
      expect(store.cart('s1')).toHaveLength(1)
    })
  })

  describe('cart', () => {
    it('[REQ-008:AC1] adding a product puts one in the cart, again adds one more', () => {
      expect(store.addToCart('s1', 1)).toEqual({
        productId: 1,
        name: '사과',
        price: 3000,
        quantity: 1,
      })
      expect(store.addToCart('s1', 1)?.quantity).toBe(2)
      expect(store.addToCart('s1', 999)).toBeUndefined()
      expect(store.cart('s2')).toEqual([])
    })

    it('[REQ-008:AC1] never goes above 99 by adding', () => {
      store.addToCart('s1', 1)
      store.setQuantity('s1', 1, 99)
      expect(store.addToCart('s1', 1)?.quantity).toBe(99)
    })

    it('[REQ-008:AC5] keeps quantities on the server (a reload reads them back)', () => {
      store.addToCart('s1', 5)
      expect(store.setQuantity('s1', 5, 4)?.quantity).toBe(4)
      expect(store.cart('s1')).toEqual([{ productId: 5, name: '우유', price: 2800, quantity: 4 }])
      expect(store.setQuantity('s1', 6, 4)).toBeUndefined()
    })

    it('[REQ-008:AC4] removing a line takes it out of the cart and the total', () => {
      store.addToCart('s1', 1)
      store.addToCart('s1', 2)
      expect(store.removeFromCart('s1', 1)).toBe(true)
      expect(store.removeFromCart('s1', 1)).toBe(false)
      expect(store.price('s1').subtotal).toBe(2500)
    })

    it('[REQ-009:AC3] prices the cart with the applied coupon', () => {
      store.addToCart('s1', 3)
      store.addToCart('s1', 3)
      store.session('s1').coupons = ['WELCOME10', 'UNKNOWN']
      expect(store.coupons('s1').map((c) => c.code)).toEqual(['WELCOME10'])
      expect(store.price('s1')).toEqual({
        subtotal: 24000,
        discount: 2400,
        shipping: 3000,
        total: 24600,
      })
    })
  })

  describe('checkout', () => {
    beforeEach(() => {
      store.login('s1', 'demo', 'demo1234')
      store.addToCart('s1', 3)
    })

    it('[REQ-009:AC4] places one order, empties the cart and the coupon', () => {
      store.session('s1').coupons = ['WELCOME10']
      const result = store.checkout('s1', form, 'k1')
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.order).toMatchObject({
        id: 4,
        userId: 'demo',
        status: 'paid',
        recipient: '홍길동',
        coupons: ['WELCOME10'],
        price: { subtotal: 12000, discount: 1200, shipping: 3000, total: 13800 },
        createdAt: '2026-12-10T00:00:00.000Z',
      })
      expect(store.cart('s1')).toEqual([])
      expect(store.session('s1').coupons).toEqual([])
    })

    it('[REQ-009:AC4] the same checkout key twice gives the same single order', () => {
      const first = store.checkout('s1', form, 'k1')
      const second = store.checkout('s1', form, 'k1')
      expect(second).toEqual(first)
      expect(store.ordersOf('demo')).toHaveLength(3)
    })

    it('without the key check, a second press places a second order (fault F16)', () => {
      store.checkout('s1', form, 'k1')
      store.addToCart('s1', 1)
      expect(store.checkout('s1', form, 'k1', false).ok).toBe(true)
      expect(store.ordersOf('demo')).toHaveLength(4)
    })

    it('fault F16: a second press right after the first places a duplicate order', () => {
      // Both requests of a double click read the cart before the first one emptied it.
      const first = store.checkout('s1', form, 'k1', false)
      const second = store.checkout('s1', form, 'k1', false)
      expect(first.ok && second.ok).toBe(true)
      if (!first.ok || !second.ok) return
      expect(second.order.id).not.toBe(first.order.id)
      expect(second.order.lines).toEqual(first.order.lines)
      expect(second.order.price).toEqual(first.order.price)
      expect(store.ordersOf('demo')).toHaveLength(4)
    })

    it('[REQ-009:AC1] returns the field errors and places nothing', () => {
      expect(store.checkout('s1', { recipient: '', address: '', payment: '' }, 'k1')).toEqual({
        ok: false,
        errors: {
          recipient: '받는 사람을 입력해 주세요',
          address: '주소를 입력해 주세요',
          payment: '결제 수단을 선택해 주세요',
        },
      })
      expect(store.cart('s1')).toHaveLength(1)
    })

    it('[REQ-009:AC4] an empty cart cannot be ordered', () => {
      store.removeFromCart('s1', 3)
      expect(store.checkout('s1', form, 'k1')).toEqual({ ok: false, empty: true })
    })
  })

  describe('orders', () => {
    it("[REQ-010:AC1] lists only the user's orders, newest first", () => {
      expect(store.ordersOf('demo').map((o) => o.id)).toEqual([3, 2])
      expect(store.ordersOf('other').map((o) => o.id)).toEqual([1])
    })

    it("[REQ-010:AC4] another user's order is not found", () => {
      expect(store.order('demo', 1)).toBeUndefined()
      expect(store.order('other', 1)?.id).toBe(1)
      expect(store.order('demo', 1, false)?.id).toBe(1)
    })

    it('[REQ-010:AC2] cancels a paid order', () => {
      expect(store.cancel('demo', 3)).toMatchObject({ ok: true, order: { status: 'cancelled' } })
      expect(store.cancel('demo', 3)).toEqual({ ok: false, reason: 'not-cancellable' })
    })

    it('[REQ-010:AC3] refuses to cancel a shipping order', () => {
      expect(store.cancel('demo', 2)).toEqual({ ok: false, reason: 'not-cancellable' })
      expect(store.order('demo', 2)?.status).toBe('shipping')
      expect(store.cancel('demo', 2, false).ok).toBe(true)
    })

    it('[REQ-010:AC4] cancelling another user\'s order is "not found"', () => {
      expect(store.cancel('demo', 1)).toEqual({ ok: false, reason: 'not-found' })
    })
  })

  it('reset restores the seed data', () => {
    store.login('s1', 'demo', 'demo1234')
    store.addToCart('s1', 1)
    store.cancel('demo', 3)
    store.products[0]!.price = 1
    store.reset()
    expect(store.sessions.size).toBe(0)
    expect(store.order('demo', 3)?.status).toBe('paid')
    expect(store.product(1)?.price).toBe(3000)
    expect(store.checkout('s9', form, 'k').ok).toBe(false)
    store.login('s1', 'demo', 'demo1234')
    store.addToCart('s1', 1)
    const placed = store.checkout('s1', form, 'k')
    expect(placed.ok && placed.order.id).toBe(4)
  })
})
