// REQ-009 AC1 and AC4: place the order once per checkout key.
import { fault } from '../../lib/faults'
import { requireUser, sidOf } from '../../lib/http'
import { store } from '../../lib/store'

interface OrderBody {
  recipient?: unknown
  address?: unknown
  payment?: unknown
  key?: unknown
}

export default defineEventHandler(async (event) => {
  requireUser(event)
  const body = ((await readBody<OrderBody>(event)) ?? {}) as OrderBody
  const form = {
    recipient: String(body.recipient ?? ''),
    address: String(body.address ?? ''),
    payment: String(body.payment ?? ''),
  }
  const key = String(body.key ?? '')
  const result = store.checkout(sidOf(event), form, key, !fault('F16'))
  if (result.ok) {
    setResponseStatus(event, 201)
    return result.order
  }
  if ('empty' in result) throw createError({ statusCode: 400, message: '장바구니가 비어 있습니다' })
  throw createError({
    statusCode: 400,
    message: '입력값을 확인해 주세요',
    data: { errors: result.errors },
  })
})
