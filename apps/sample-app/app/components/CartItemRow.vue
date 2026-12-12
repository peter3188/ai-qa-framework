<script setup lang="ts">
import { formatKrw, lineTotal, MAX_QUANTITY, MIN_QUANTITY, type CartItem } from '~/utils/cart'

const props = defineProps<{ item: CartItem }>()
const emit = defineEmits<{ 'update:quantity': [value: number] }>()

function onChange(event: Event) {
  const target = event.target as HTMLInputElement
  emit('update:quantity', Number(target.value))
}
</script>

<template>
  <li :data-testid="`cart-row-${props.item.id}`">
    <span>{{ props.item.name }}</span>
    <input
      :aria-label="`${props.item.name} 수량`"
      :data-testid="`qty-${props.item.id}`"
      type="number"
      :min="MIN_QUANTITY"
      :max="MAX_QUANTITY"
      step="1"
      :value="props.item.quantity"
      @change="onChange"
    />
    <span :data-testid="`line-total-${props.item.id}`">{{ formatKrw(lineTotal(props.item)) }}</span>
  </li>
</template>
