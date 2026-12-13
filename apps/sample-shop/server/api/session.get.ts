// Who is logged in, and how many items are in the cart (header).
import { sidOf } from '../lib/http'
import { store } from '../lib/store'

export default defineEventHandler((event) => {
  const sid = sidOf(event)
  const user = store.user(sid)
  return {
    user: user ? { id: user.id, name: user.name } : null,
    cartCount: store.cart(sid).reduce((sum, line) => sum + line.quantity, 0),
  }
})
