// REQ-007: product search, category filter and sorting. Pure functions shared by server and app.

export const CATEGORIES = {
  all: '전체',
  fruit: '과일',
  bakery: '빵',
  drink: '음료',
} as const

export type Category = Exclude<keyof typeof CATEGORIES, 'all'>
export type CategoryFilter = keyof typeof CATEGORIES

export const SORTS = {
  name: '이름순',
  'price-asc': '낮은 가격순',
  'price-desc': '높은 가격순',
} as const

export type SortKey = keyof typeof SORTS

export interface Product {
  id: number
  name: string
  category: Category
  price: number
  stock: number
  tags: string[]
}

export interface ProductQuery {
  q?: string
  category?: CategoryFilter
  sort?: SortKey
}

export const isCategoryFilter = (value: unknown): value is CategoryFilter =>
  typeof value === 'string' && Object.hasOwn(CATEGORIES, value)

export const isSortKey = (value: unknown): value is SortKey =>
  typeof value === 'string' && Object.hasOwn(SORTS, value)

// Code-point order, so the result does not depend on the runtime's collation data.
const byName = (a: Product, b: Product) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

/**
 * REQ-007 AC1–AC3: the trimmed query matches product names case-insensitively (empty = all),
 * `all` keeps every category, and ties in price are ordered by name.
 */
export function searchProducts(products: readonly Product[], query: ProductQuery): Product[] {
  const needle = (query.q ?? '').trim().toLocaleLowerCase('ko')
  const category = query.category ?? 'all'
  const sort = query.sort ?? 'name'
  const found = products.filter(
    (p) =>
      (needle === '' || p.name.toLocaleLowerCase('ko').includes(needle)) &&
      (category === 'all' || p.category === category),
  )
  return found.sort((a, b) => {
    if (sort === 'price-asc' && a.price !== b.price) return a.price - b.price
    if (sort === 'price-desc' && a.price !== b.price) return b.price - a.price
    return byName(a, b)
  })
}
