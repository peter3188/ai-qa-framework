import { canCancel } from '../../shared/orders'
import type { Order } from './store'

/** An order as the API returns it: with whether the UI may offer "주문 취소" (REQ-010 AC2–AC3). */
export const orderView = (order: Order, cancellable = canCancel(order.status)) => ({
  ...order,
  cancellable,
})
