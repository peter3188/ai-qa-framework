<script setup lang="ts">
import { chartPoints, linePath, thresholdY, type ChartBox } from '../utils/chart'
import { formatDateTime, formatPercent } from '../utils/format'

// No withDefaults: Stryker cannot instrument the hoisted defaults object (ADR-018).
const props = defineProps<{
  title: string
  labels: string[]
  values: (number | null)[]
  threshold?: number | null
}>()
const limit = computed(() => props.threshold ?? null)

const box: ChartBox = { width: 320, height: 120, min: 0, max: 100, padding: 8 }
const path = computed(() => linePath(props.values, box))
const points = computed(() => chartPoints(props.values, box))
const last = computed(() => [...props.values].reverse().find((v) => v !== null) ?? null)
const summary = computed(
  () => `${props.title}: 최근 ${props.values.length}회, 마지막 값 ${formatPercent(last.value)}`,
)
</script>

<template>
  <figure class="card trend">
    <figcaption>
      <span>{{ title }}</span>
      <strong>{{ formatPercent(last) }}</strong>
    </figcaption>
    <svg
      :viewBox="`0 0 ${box.width} ${box.height}`"
      role="img"
      :aria-label="summary"
      preserveAspectRatio="none"
    >
      <line
        v-if="limit !== null"
        class="threshold"
        :x1="box.padding"
        :x2="box.width - box.padding"
        :y1="thresholdY(limit, box)"
        :y2="thresholdY(limit, box)"
      />
      <path class="line" :d="path" />
      <circle v-for="p in points" :key="p.index" class="dot" :cx="p.x" :cy="p.y" r="2.5" />
    </svg>
    <details>
      <summary>값 보기</summary>
      <table>
        <thead>
          <tr>
            <th scope="col">실행</th>
            <th scope="col">{{ title }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(value, i) in values" :key="i">
            <td>{{ formatDateTime(labels[i] ?? '') }}</td>
            <td>{{ formatPercent(value) }}</td>
          </tr>
        </tbody>
      </table>
    </details>
  </figure>
</template>
