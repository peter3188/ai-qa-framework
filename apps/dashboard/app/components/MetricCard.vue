<script setup lang="ts">
import { compareMetric } from '../utils/format'

const props = withDefaults(
  defineProps<{
    label: string
    value: string
    current?: number | null
    previous?: number | null
    unit?: '%p' | ''
    higherIsBetter?: boolean
    /** Target shown under the value, e.g. "목표 ≥ 80%". */
    target?: string
    /** Whether the value meets its target; null when there is none. */
    ok?: boolean | null
  }>(),
  { current: null, previous: null, unit: '%p', higherIsBetter: true, target: '', ok: null },
)

const delta = computed(() =>
  compareMetric(props.current, props.previous, {
    unit: props.unit,
    higherIsBetter: props.higherIsBetter,
  }),
)
const arrow = { up: '▲', down: '▼', flat: '' } as const
</script>

<template>
  <div class="card metric" :data-ok="ok === null ? undefined : String(ok)">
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
      {{ target }}<span v-if="ok !== null"> · {{ ok ? '충족' : '미달' }}</span>
    </dd>
  </div>
</template>
