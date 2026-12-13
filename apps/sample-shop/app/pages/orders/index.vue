<script setup lang="ts">
// REQ-010 AC1: the user's orders, newest first.
import { formatWon, type PriceBreakdown } from '#shared/money'
import { ORDER_STATUS, type OrderStatus } from '#shared/orders'

definePageMeta({ middleware: 'auth' })

interface OrderSummary {
  id: number
  createdAt: string
  status: OrderStatus
  price: PriceBreakdown
}
interface Row {
  id: number
  date: string
  status: string
  total: string
}

const { data } = await useFetch<OrderSummary[]>('/api/orders')
const rows = ref<Row[]>([])
watch(
  data,
  (list) => {
    try {
      rows.value = (list ?? []).map((o) => ({
        id: o.id,
        date: o.createdAt.slice(0, 10),
        status: ORDER_STATUS[o.status],
        total: formatWon(o.price.total),
      }))
    } catch (error) {
      console.error('주문 내역을 표시하지 못했습니다', error)
      rows.value = []
    }
  },
  { immediate: true },
)
</script>

<template>
  <section>
    <h1>주문 내역</h1>
    <p v-if="rows.length === 0" data-testid="orders-empty">주문 내역이 없습니다</p>
    <ul v-else>
      <li v-for="row in rows" :key="row.id" data-testid="order-row">
        <NuxtLink :to="`/orders/${row.id}`">주문 #{{ row.id }}</NuxtLink>
        {{ row.date }} · <span data-testid="order-row-status">{{ row.status }}</span> ·
        {{ row.total }}
      </li>
    </ul>
  </section>
</template>
