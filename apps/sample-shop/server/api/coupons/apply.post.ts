// REQ-009 AC3: one coupon per order; applying another replaces it.
import { findCoupon } from '#shared/money'
import { fault } from '../../lib/faults'
import { sidOf } from '../../lib/http'
import { store } from '../../lib/store'

export default defineEventHandler(async (event) => {
  const body = (await readBody<{ code?: unknown }>(event)) ?? {}
  const code = String(body.code ?? '').trim()
  const coupon = findCoupon(fault('F20') ? code.toUpperCase() : code)
  if (!coupon) {
    if (fault('F06')) throw createError({ statusCode: 500, message: 'Server Error' })
    throw createError({ statusCode: 400, message: '사용할 수 없는 쿠폰입니다' })
  }
  const sid = sidOf(event)
  if (coupon.discount(store.price(sid).subtotal) === 0)
    throw createError({ statusCode: 400, message: '쿠폰 사용 조건을 만족하지 않습니다' })
  const session = store.session(sid)
  session.coupons = fault('F14') ? [...session.coupons, coupon.code] : [coupon.code]
  return { coupons: session.coupons, price: store.price(sid) }
})
