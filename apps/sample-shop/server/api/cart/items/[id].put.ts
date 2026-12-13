// REQ-008 AC2 and AC5: change a quantity; an invalid one is refused and the quantity kept.
import { QUANTITY_MESSAGES, validateQuantity } from '#shared/quantity'
import { fault } from '../../../lib/faults'
import { idParam, sidOf } from '../../../lib/http'
import { store } from '../../../lib/store'

export default defineEventHandler(async (event) => {
  const id = idParam(event, '장바구니에 없는 상품입니다')
  const body = (await readBody<{ quantity?: unknown }>(event)) ?? {}
  const input = typeof body.quantity === 'number' ? body.quantity : String(body.quantity ?? '')
  const checked = validateQuantity(input)
  const n = Number(input)
  const faulty =
    (fault('F08') && n === 100) ||
    (fault('F09') && Number.isInteger(n) && n <= 0 && String(input).trim() !== '') ||
    (fault('F10') && n > 0 && n < 100 && !Number.isInteger(n))
  if (!checked.ok && !faulty)
    throw createError({ statusCode: 400, message: QUANTITY_MESSAGES[checked.error] })
  const quantity = checked.ok ? checked.value : n
  const sid = sidOf(event)
  const current = store.cart(sid).find((l) => l.productId === id)
  if (!current) throw createError({ statusCode: 404, message: '장바구니에 없는 상품입니다' })
  if (fault('F15')) return { ...current, quantity }
  return store.setQuantity(sid, id, quantity)
})
