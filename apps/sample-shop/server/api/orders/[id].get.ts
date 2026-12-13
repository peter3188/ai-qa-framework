// REQ-010 AC4: another user's order is "not found".
import { fault } from '../../lib/faults'
import { idParam, requireUser } from '../../lib/http'
import { store } from '../../lib/store'
import { orderView } from '../../lib/views'

const NOT_FOUND = '주문을 찾을 수 없습니다'

export default defineEventHandler((event) => {
  const user = requireUser(event)
  const order = store.order(user.id, idParam(event, NOT_FOUND), !fault('F18'))
  if (!order) throw createError({ statusCode: 404, message: NOT_FOUND })
  return orderView(order, fault('F17') ? order.status !== 'cancelled' : undefined)
})
