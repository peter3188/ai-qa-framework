// REQ-008 AC1: add one item of a product.
import { sidOf } from '../../../lib/http'
import { store } from '../../../lib/store'

export default defineEventHandler(async (event) => {
  const body = (await readBody<{ productId?: unknown }>(event)) ?? {}
  const line = store.addToCart(sidOf(event), Number(body.productId))
  if (!line) throw createError({ statusCode: 404, message: '상품을 찾을 수 없습니다' })
  setResponseStatus(event, 201)
  return line
})
