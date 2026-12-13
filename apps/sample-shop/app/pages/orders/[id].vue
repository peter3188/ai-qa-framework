<script setup lang="ts">
// REQ-010 AC2–AC4: order detail and cancellation.
import { formatWon, type PriceBreakdown } from '#shared/money'
import { ORDER_STATUS, PAYMENT_METHODS, type OrderStatus, type PaymentMethod } from '#shared/orders'

definePageMeta({ middleware: 'auth' })

interface OrderDetail {
  id: number
  status: OrderStatus
  recipient: string
  address: string
  payment: PaymentMethod
  lines: { productId: number; name: string; price: number; quantity: number }[]
  price: PriceBreakdown
  cancellable: boolean
}

const route = useRoute()
const { data: order, error } = await useFetch<OrderDetail>(`/api/orders/${route.params.id}`, {
  deep: true,
})
const failed = ref('')

async function cancel() {
  try {
    order.value = await $fetch<OrderDetail>(`/api/orders/${route.params.id}/cancel`, {
      method: 'POST',
    })
    failed.value = ''
  } catch (e) {
    failed.value = messageOf(e, '주문을 취소하지 못했습니다')
  }
}
</script>

<template>
  <section>
    <p v-if="error" role="alert">
      {{ error.statusCode === 404 ? '주문을 찾을 수 없습니다' : '주문을 불러오지 못했습니다' }}
    </p>
    <template v-else-if="order">
      <h1>주문 #{{ order.id }}</h1>
      <p>
        상태: <span data-testid="order-status">{{ ORDER_STATUS[order.status] }}</span>
      </p>
      <p>{{ order.recipient }} · {{ order.address }} · {{ PAYMENT_METHODS[order.payment] }}</p>
      <ul>
        <li v-for="line in order.lines" :key="line.productId">
          {{ line.name }} × {{ line.quantity }}
        </li>
      </ul>
      <p>
        결제 금액 <span data-testid="order-total">{{ formatWon(order.price.total) }}</span>
      </p>
      <button v-if="order.cancellable" type="button" @click="cancel">주문 취소</button>
      <p v-if="failed" role="alert">{{ failed }}</p>
    </template>
    <NuxtLink to="/orders">주문 내역으로</NuxtLink>
  </section>
</template>
