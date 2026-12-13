<script setup lang="ts">
// REQ-009: recipient, address, payment method, one coupon, and a single order per checkout.
import { formatWon, type PriceBreakdown } from '#shared/money'
import { PAYMENT_METHODS } from '#shared/orders'

definePageMeta({ middleware: 'auth' })

const { data: cart } = await useFetch<{ lines: unknown[]; coupons: string[]; price: PriceBreakdown }>(
  '/api/cart',
  { deep: true },
)
const { refresh: refreshSession } = useSession()
const form = reactive({ recipient: '', address: '', payment: '' })
const coupon = ref('')
const couponMessage = ref('')
const couponError = ref('')
const fieldErrors = ref<Record<string, string>>({})
const failed = ref('')
// One key per visit of this page: pressing "결제하기" twice places one order (REQ-009 AC4).
const key = ref('')
onMounted(() => (key.value = crypto.randomUUID()))

async function applyCoupon() {
  try {
    const result = await $fetch<{ coupons: string[]; price: PriceBreakdown }>(
      '/api/coupons/apply',
      { method: 'POST', body: { code: coupon.value } },
    )
    if (cart.value) {
      cart.value.coupons = result.coupons
      cart.value.price = result.price
    }
    couponMessage.value = `쿠폰 ${result.coupons.join(', ')} 적용됨`
    couponError.value = ''
  } catch (e) {
    couponError.value = messageOf(e, '쿠폰을 적용하지 못했습니다')
    couponMessage.value = ''
  }
}

async function pay() {
  try {
    const order = await $fetch<{ id: number }>('/api/orders', {
      method: 'POST',
      body: { ...form, key: key.value },
    })
    await refreshSession()
    await navigateTo(`/orders/${order.id}`)
  } catch (e) {
    fieldErrors.value = fieldErrorsOf(e)
    failed.value = messageOf(e, '주문하지 못했습니다')
  }
}
</script>

<template>
  <section>
    <h1>주문·결제</h1>
    <p v-if="!cart || cart.lines.length === 0" data-testid="checkout-empty">
      장바구니가 비어 있습니다
    </p>
    <form v-else novalidate @submit.prevent="pay">
      <label>
        받는 사람
        <input v-model="form.recipient" type="text" name="recipient" />
      </label>
      <p v-if="fieldErrors.recipient" role="alert">{{ fieldErrors.recipient }}</p>
      <label>
        주소
        <input v-model="form.address" type="text" name="address" />
      </label>
      <p v-if="fieldErrors.address" role="alert">{{ fieldErrors.address }}</p>
      <fieldset>
        <legend>결제 수단</legend>
        <label v-for="(label, value) in PAYMENT_METHODS" :key="value">
          <input v-model="form.payment" type="radio" name="payment" :value="value" />
          {{ label }}
        </label>
      </fieldset>
      <p v-if="fieldErrors.payment" role="alert">{{ fieldErrors.payment }}</p>

      <label>
        쿠폰 코드
        <input v-model="coupon" type="text" name="coupon" />
      </label>
      <button type="button" @click="applyCoupon">쿠폰 적용</button>
      <p v-if="couponMessage" role="status">{{ couponMessage }}</p>
      <p v-if="couponError" role="alert">{{ couponError }}</p>

      <dl>
        <dt>상품 합계</dt>
        <dd data-testid="subtotal">{{ formatWon(cart.price.subtotal) }}</dd>
        <dt>할인</dt>
        <dd data-testid="discount">{{ formatWon(cart.price.discount) }}</dd>
        <dt>배송비</dt>
        <dd data-testid="shipping">{{ formatWon(cart.price.shipping) }}</dd>
        <dt>결제 금액</dt>
        <dd data-testid="total">{{ formatWon(cart.price.total) }}</dd>
      </dl>
      <p v-if="failed" role="alert">{{ failed }}</p>
      <button type="submit">결제하기</button>
    </form>
  </section>
</template>
