<script setup lang="ts">
// REQ-007 AC5 (detail), REQ-008 AC1 (add to cart).
import { CATEGORIES, type Product } from '#shared/catalog'
import { formatWon } from '#shared/money'

const route = useRoute()
const { data: product, error } = await useFetch<Product>(`/api/products/${route.params.id}`)
const { refresh } = useSession()
const added = ref('')
const failed = ref('')

async function add() {
  try {
    await $fetch('/api/cart/items', { method: 'POST', body: { productId: product.value?.id } })
    added.value = '장바구니에 담았습니다'
    failed.value = ''
    await refresh()
  } catch (e) {
    failed.value = messageOf(e, '장바구니에 담지 못했습니다')
  }
}

// Remember the product once the page has settled.
onMounted(() => {
  window.setTimeout(() => {
    if (product.value) saveRecent(product.value)
  }, 0)
})
</script>

<template>
  <section>
    <p v-if="error" role="alert">
      {{ error.statusCode === 404 ? '상품을 찾을 수 없습니다' : '상품을 불러오지 못했습니다' }}
    </p>
    <template v-else-if="product">
      <h1>{{ product.name }}</h1>
      <p>
        {{ CATEGORIES[product.category] }} · <span data-testid="price">{{ formatWon(product.price) }}</span>
        · 재고 {{ product.stock }}개
      </p>
      <button type="button" @click="add">장바구니 담기</button>
      <p v-if="added" role="status">{{ added }}</p>
      <p v-if="failed" role="alert">{{ failed }}</p>
    </template>
    <NuxtLink to="/">목록으로</NuxtLink>
  </section>
</template>
