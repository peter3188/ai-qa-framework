// REQ-007 AC5: product detail; an unknown product is a 404.
import { fault } from '../../lib/faults'
import { idParam } from '../../lib/http'
import { store } from '../../lib/store'

const NOT_FOUND = '상품을 찾을 수 없습니다'

export default defineEventHandler((event) => {
  const id = idParam(event, NOT_FOUND)
  if (fault('F01') && id === 3) throw createError({ statusCode: 500, message: 'Server Error' })
  const product = store.product(id)
  if (!product) throw createError({ statusCode: 404, message: NOT_FOUND })
  if (fault('F02') && id === 2) return { ...product, tags: undefined }
  return product
})
