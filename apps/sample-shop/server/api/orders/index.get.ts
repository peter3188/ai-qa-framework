// REQ-010 AC1: the user's orders, newest first.
import { fault } from '../../lib/faults'
import { requireUser } from '../../lib/http'
import { store } from '../../lib/store'
import { orderView } from '../../lib/views'

export default defineEventHandler((event) => {
  const user = requireUser(event)
  const orders = store.ordersOf(user.id).map((o) => orderView(o))
  return fault('F07') ? { orders } : orders
})
