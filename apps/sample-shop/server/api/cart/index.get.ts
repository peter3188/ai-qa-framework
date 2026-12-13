// REQ-008: the cart with its price breakdown (REQ-009 AC2–AC3 for coupons and shipping).
import { fault } from '../../lib/faults'
import { sidOf } from '../../lib/http'
import { store } from '../../lib/store'

export default defineEventHandler((event) => {
  const sid = sidOf(event)
  const lines = store
    .cart(sid)
    .map((line) =>
      fault('F05') && store.product(line.productId)?.category === 'drink'
        ? { ...line, name: undefined }
        : line,
    )
  return { lines, coupons: store.session(sid).coupons, price: store.price(sid) }
})
