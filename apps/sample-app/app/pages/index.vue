<script setup lang="ts">
import { formatKrw } from '~/utils/cart'

const { items, error, total, setQuantity } = useCart()

// Lets E2E tests wait until event handlers are attached after SSR hydration.
const hydrated = ref(false)
onMounted(() => {
  hydrated.value = true
})
</script>

<template>
  <main :data-hydrated="hydrated">
    <h1>장바구니</h1>
    <ul>
      <CartItemRow
        v-for="item in items"
        :key="item.id"
        :item="item"
        @update:quantity="(value) => setQuantity(item.id, value)"
      />
    </ul>
    <p v-if="error" role="alert" data-testid="cart-error">{{ error }}</p>
    <p>
      합계 <strong data-testid="cart-total">{{ formatKrw(total) }}</strong>
    </p>
  </main>
</template>
