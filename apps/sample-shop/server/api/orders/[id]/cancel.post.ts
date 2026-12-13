// REQ-010 AC2–AC3: only a paid order can be cancelled.
import { fault } from '../../../lib/faults'
import { idParam, requireUser } from '../../../lib/http'
import { store } from '../../../lib/store'
import { orderView } from '../../../lib/views'

export default defineEventHandler((event) => {
  const user = requireUser(event)
  const result = store.cancel(user.id, idParam(event, '주문을 찾을 수 없습니다'), !fault('F17'))
  if (result.ok) return orderView(result.order)
  if (result.reason === 'not-found')
    throw createError({ statusCode: 404, message: '주문을 찾을 수 없습니다' })
  throw createError({ statusCode: 409, message: '배송이 시작된 주문은 취소할 수 없습니다' })
})
