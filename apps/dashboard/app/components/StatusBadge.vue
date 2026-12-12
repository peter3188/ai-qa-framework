<script setup lang="ts">
/** Status as text + colour (never colour alone, WCAG 1.4.1). */
const props = defineProps<{ status: string }>()

const LABELS: Record<string, string> = {
  passed: '통과',
  failed: '실패',
  skipped: '건너뜀',
  pending: '대기',
  other: '기타',
  partial: '일부',
  uncovered: '미커버',
  open: '미해결',
  mitigated: '완화됨',
  resolved: '해결됨',
}
const TONES: Record<string, 'good' | 'bad' | 'warn' | 'neutral'> = {
  passed: 'good',
  resolved: 'good',
  failed: 'bad',
  open: 'bad',
  uncovered: 'bad',
  partial: 'warn',
  mitigated: 'warn',
  skipped: 'neutral',
  pending: 'neutral',
  other: 'neutral',
}
const label = computed(() => LABELS[props.status] ?? props.status)
const tone = computed(() => TONES[props.status] ?? 'neutral')
</script>

<template>
  <span class="badge" :data-tone="tone">{{ label }}</span>
</template>
