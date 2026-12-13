import type { Product } from '#shared/catalog'

interface RecentEntry {
  id: number
  name: string
  tags: string[]
}

const KEY = 'aqf-shop-recent'

function readRecent(): RecentEntry[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(list) ? (list as RecentEntry[]) : []
  } catch {
    return []
  }
}

/** Remembers the last five products seen (shown nowhere yet; kept for later features). */
export function saveRecent(product: Product): void {
  const entry = { id: product.id, name: product.name, tags: product.tags.slice(0, 2) }
  const others = readRecent().filter((e) => e.id !== product.id)
  localStorage.setItem(KEY, JSON.stringify([entry, ...others].slice(0, 5)))
}
