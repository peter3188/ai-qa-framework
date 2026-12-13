import { describe, expect, it } from 'vitest'
import { isCategoryFilter, isSortKey, searchProducts, type Product } from '../shared/catalog'

const product = (id: number, name: string, category: Product['category'], price: number) => ({
  id,
  name,
  category,
  price,
  stock: 1,
  tags: [],
})
const PRODUCTS: Product[] = [
  product(1, '사과', 'fruit', 3000),
  product(2, 'Apple Pie', 'bakery', 12000),
  product(3, '크루아상', 'bakery', 3500),
  product(4, 'Green Tea', 'drink', 3500),
  product(5, '바나나', 'fruit', 2500),
]
const names = (list: Product[]) => list.map((p) => p.name)

// Test design (REQ-007)
// | technique            | input                                  | expected                       |
// | EP: empty query      | '', '  '                               | every product                  |
// | EP: case / trim      | 'apple', ' APPLE '                     | Apple Pie                      |
// | EP: no match         | 'zzz'                                  | []                             |
// | EP: category         | all / fruit / drink                    | that category only             |
// | decision: sort       | name / price-asc / price-desc, ties    | ordered, ties by name          |
describe('searchProducts', () => {
  it('[REQ-007:AC1] an empty or blank query returns every product', () => {
    expect(searchProducts(PRODUCTS, {})).toHaveLength(5)
    expect(searchProducts(PRODUCTS, { q: '  ' })).toHaveLength(5)
  })

  it('[REQ-007:AC1] matches names case-insensitively after trimming', () => {
    expect(names(searchProducts(PRODUCTS, { q: 'apple' }))).toEqual(['Apple Pie'])
    expect(names(searchProducts(PRODUCTS, { q: ' APPLE ' }))).toEqual(['Apple Pie'])
    expect(names(searchProducts(PRODUCTS, { q: '사' }))).toEqual(['사과'])
  })

  it('[REQ-007:AC4] no match gives an empty list', () => {
    expect(searchProducts(PRODUCTS, { q: 'zzz' })).toEqual([])
  })

  it('[REQ-007:AC2] filters by category, and all keeps every category', () => {
    expect(names(searchProducts(PRODUCTS, { category: 'fruit' }))).toEqual(['바나나', '사과'])
    expect(names(searchProducts(PRODUCTS, { category: 'drink' }))).toEqual(['Green Tea'])
    expect(searchProducts(PRODUCTS, { category: 'all' })).toHaveLength(5)
  })

  it('[REQ-007:AC3] sorts by name by default and by price both ways, ties by name', () => {
    expect(names(searchProducts(PRODUCTS, {}))).toEqual([
      'Apple Pie',
      'Green Tea',
      '바나나',
      '사과',
      '크루아상',
    ])
    expect(names(searchProducts(PRODUCTS, { sort: 'price-asc' }))).toEqual([
      '바나나',
      '사과',
      'Green Tea',
      '크루아상',
      'Apple Pie',
    ])
    expect(names(searchProducts(PRODUCTS, { sort: 'price-desc' }))).toEqual([
      'Apple Pie',
      'Green Tea',
      '크루아상',
      '사과',
      '바나나',
    ])
  })

  it('[REQ-007:AC1] combines query, category and sort, and does not change the input', () => {
    const before = names(PRODUCTS)
    expect(
      names(searchProducts(PRODUCTS, { q: 'a', category: 'bakery', sort: 'price-asc' })),
    ).toEqual(['Apple Pie'])
    expect(names(PRODUCTS)).toEqual(before)
  })
})

describe('query guards', () => {
  it('accepts only known categories and sorts', () => {
    expect(['all', 'fruit', 'bakery', 'drink'].every(isCategoryFilter)).toBe(true)
    expect([undefined, 'toString', 'meat', 1].some(isCategoryFilter)).toBe(false)
    expect(['name', 'price-asc', 'price-desc'].every(isSortKey)).toBe(true)
    expect(['price', 'constructor', null].some(isSortKey)).toBe(false)
  })
})
