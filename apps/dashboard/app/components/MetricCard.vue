<script setup lang="ts">
import { compareMetric, type Goal } from '../utils/format'

// No withDefaults: Stryker cannot instrument the hoisted defaults object (ADR-018).
const props = defineProps<{
  label: string
  value: string
  current?: number | null
  previous?: number | null
  unit?: '%p' | ''
  /** For counts like failed tests. Vue casts an absent boolean prop to false, so absent = higher is better. */
  lowerIsBetter?: boolean
  /** Target shown under the value, e.g. "목표 ≥ 80%". */
  target?: string
  /** Whether the value meets its target (a string: an absent boolean prop would become false). */
  goal?: Goal
}>()
const meets = computed(() => (props.goal === undefined ? null : props.goal === 'met'))

const delta = computed(() =>
  compareMetric(props.current, props.previous, {
    unit: props.unit ?? '%p',
    higherIsBetter: !props.lowerIsBetter,
  }),
)
const arrow = { up: '▲', down: '▼', flat: '' } as const
</script>

<template>
  <div class="card metric" :data-ok="meets === null ? undefined : String(meets)">
    <dt>{{ label }}</dt>
    <dd class="value">{{ value }}</dd>
    <dd
      v-if="delta"
      class="delta"
      :data-good="delta.good === null ? undefined : String(delta.good)"
    >
      <span aria-hidden="true">{{ arrow[delta.trend] }}</span>
      <span class="sr-only">이전 실행 대비</span>
      {{ delta.text }}
    </dd>
    <dd v-if="target" class="target">
      {{ target }}<span v-if="meets !== null"> · {{ meets ? '충족' : '미달' }}</span>
    </dd>
  </div>
</template>
