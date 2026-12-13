<script setup lang="ts">
// REQ-007 AC1–AC4: search, category filter and sorting live in the URL query.
import { CATEGORIES, SORTS, isCategoryFilter, isSortKey, type Product } from '#shared/catalog'
import { formatWon } from '#shared/money'

const route = useRoute()
const query = computed(() => ({
  q: typeof route.query.q === 'string' ? route.query.q : '',
  category: isCategoryFilter(route.query.category) ? route.query.category : 'all',
  sort: isSortKey(route.query.sort) ? route.query.sort : 'name',
}))
const { data: products, error } = await useFetch<Product[]>('/api/products', { query })

const text = ref(query.value.q)
watch(
  () => query.value.q,
  (q) => (text.value = q),
)

function search() {
  return navigateTo({ query: { ...route.query, q: text.value.trim() || undefined } })
}
const withQuery = (patch: Record<string, string>) => ({ query: { ...route.query, ...patch } })
</script>

<template>
  <section>
    <h1>상품</h1>
    <form role="search" @submit.prevent="search">
      <input v-model="text" type="search" aria-label="상품 검색" placeholder="상품 이름" />
      <button type="submit">검색</button>
    </form>
    <nav aria-label="카테고리">
      <NuxtLink
        v-for="(label, key) in CATEGORIES"
        :key="key"
        :to="withQuery({ category: key })"
        :aria-current="query.category === key ? 'page' : undefined"
        >{{ label }}</NuxtLink
      >
    </nav>
    <nav aria-label="정렬">
      <NuxtLink
        v-for="(label, key) in SORTS"
        :key="key"
        :to="withQuery({ sort: key })"
        :aria-current="query.sort === key ? 'page' : undefined"
        >{{ label }}</NuxtLink
      >
    </nav>
    <p v-if="error" role="alert">상품을 불러오지 못했습니다</p>
    <p v-else-if="products && products.length === 0" data-testid="empty">검색 결과가 없습니다</p>
    <ul v-else data-testid="products">
      <li v-for="p in products" :key="p.id" data-testid="product">
        <NuxtLink :to="`/products/${p.id}`">{{ p.name }}</NuxtLink>
        —
        <span data-testid="price">{{ formatWon(Number(p.price)) }}</span>
      </li>
    </ul>
  </section>
</template>
