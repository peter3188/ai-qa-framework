<script setup lang="ts">
// REQ-008 AC2–AC5: quantities, removal and the price summary of the cart.
import { findCoupon, formatWon, priceOrder } from '#shared/money'

interface Line {
  productId: number
  name: string
  price: number
  quantity: number
}

const { data: cart } = await useFetch<{ lines: Line[]; coupons: string[] }>('/api/cart', {
  deep: true,
})
const { refresh: refreshSession } = useSession()
const drafts = reactive<Record<number, string>>({})
const errors = reactive<Record<number, string>>({})

watch(
  cart,
  (value) => {
    for (const line of value?.lines ?? []) drafts[line.productId] ??= String(line.quantity)
  },
  { immediate: true },
)

const lines = computed(() => cart.value?.lines ?? [])
const price = computed(() =>
  priceOrder(
    lines.value,
    (cart.value?.coupons ?? []).flatMap((code) => findCoupon(code) ?? []),
  ),
)
const label = (line: Line) => `${line.name} (${formatWon(line.price)})`

async function change(line: Line) {
  try {
    const updated = await $fetch<Line>(`/api/cart/items/${line.productId}`, {
      method: 'PUT',
      body: { quantity: drafts[line.productId] },
    })
    line.quantity = updated.quantity
    drafts[line.productId] = String(updated.quantity)
    delete errors[line.productId]
    await refreshSession()
  } catch (e) {
    errors[line.productId] = messageOf(e, '수량을 바꾸지 못했습니다')
  }
}

async function remove(line: Line) {
  await $fetch(`/api/cart/items/${line.productId}`, { method: 'DELETE' })
  if (cart.value) cart.value.lines = cart.value.lines.filter((l) => l.productId !== line.productId)
  await refreshSession()
}
</script>

<template>
  <section>
    <h1>장바구니</h1>
    <p v-if="lines.length === 0" data-testid="cart-empty">장바구니가 비어 있습니다</p>
    <template v-else>
      <ul>
        <li v-for="line in lines" :key="line.productId" :data-testid="`line-${line.productId}`">
          <span data-testid="line-label">{{ label(line) }}</span>
          <input
            v-model="drafts[line.productId]"
            type="text"
            inputmode="numeric"
            :aria-label="`${line.name} 수량`"
            :data-testid="`qty-${line.productId}`"
          />
          <button type="button" @click="change(line)">변경</button>
          <button type="button" @click="remove(line)">삭제</button>
          <span data-testid="line-quantity">{{ line.quantity }}개</span>
          <p v-if="errors[line.productId]" role="alert">{{ errors[line.productId] }}</p>
        </li>
      </ul>
      <dl>
        <dt>상품 합계</dt>
        <dd data-testid="subtotal">{{ formatWon(price.subtotal) }}</dd>
        <dt>할인</dt>
        <dd data-testid="discount">{{ formatWon(price.discount) }}</dd>
        <dt>배송비</dt>
        <dd data-testid="shipping">{{ formatWon(price.shipping) }}</dd>
        <dt>결제 예정 금액</dt>
        <dd data-testid="total">{{ formatWon(price.total) }}</dd>
      </dl>
      <NuxtLink to="/checkout">주문하기</NuxtLink>
    </template>
  </section>
</template>
