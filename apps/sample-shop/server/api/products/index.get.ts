// REQ-007 AC1–AC4: product search, category filter, sorting.
import { isCategoryFilter, isSortKey, searchProducts, type SortKey } from '#shared/catalog'
import { fault, faults } from '../../lib/faults'
import { store } from '../../lib/store'

export default defineEventHandler((event) => {
  const query = getQuery(event)
  if (faults.sometimes('F19', 0.3)) throw createError({ statusCode: 500, message: 'Server Error' })
  const q = typeof query.q === 'string' ? query.q : ''
  const category = isCategoryFilter(query.category) ? query.category : 'all'
  let sort: SortKey = isSortKey(query.sort) ? query.sort : 'name'
  if (fault('F13') && sort === 'price-asc') sort = 'price-desc'
  let items = searchProducts(store.products, { q, category, sort })
  if (fault('F11')) items = items.filter((p) => p.name.includes(q.trim()))
  if (fault('F12') && category === 'drink')
    items = searchProducts(store.products, { q, sort }).filter((p) => p.category !== 'fruit')
  return items.map((p) =>
    fault('F03') && sort === 'price-desc' && p.id === 6 ? { ...p, price: '가격 문의' } : p,
  )
})
