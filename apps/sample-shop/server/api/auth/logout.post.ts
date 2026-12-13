// REQ-006 AC3.
import { sidOf } from '../../lib/http'
import { store } from '../../lib/store'

export default defineEventHandler((event) => {
  store.logout(sidOf(event))
  return { ok: true }
})
