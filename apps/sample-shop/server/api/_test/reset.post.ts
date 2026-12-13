// Evaluation-only API (SHOP_TEST_API=1): restore the seed data.
import { store } from '../../lib/store'
import { testApiOnly } from '../../lib/test-api'

export default defineEventHandler(() => {
  testApiOnly()
  store.reset()
  return { ok: true }
})
