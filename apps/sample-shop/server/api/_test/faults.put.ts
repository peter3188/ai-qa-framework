// Evaluation-only API (SHOP_TEST_API=1): switch the active faults without restarting.
import { faults, parseFaults } from '../../lib/faults'
import { testApiOnly } from '../../lib/test-api'

export default defineEventHandler(async (event) => {
  testApiOnly()
  const body = (await readBody<{ faults?: unknown; seed?: unknown }>(event)) ?? {}
  const ids = Array.isArray(body.faults) ? parseFaults(body.faults.join(',')) : []
  faults.set(ids, Number.isInteger(body.seed) ? (body.seed as number) : 1)
  return { faults: faults.list(), seed: faults.seed }
})
