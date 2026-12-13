// REQ-008 AC4.
import { idParam, sidOf } from '../../../lib/http'
import { store } from '../../../lib/store'

export default defineEventHandler((event) => {
  const id = idParam(event, '장바구니에 없는 상품입니다')
  if (!store.removeFromCart(sidOf(event), id))
    throw createError({ statusCode: 404, message: '장바구니에 없는 상품입니다' })
  return { ok: true }
})
