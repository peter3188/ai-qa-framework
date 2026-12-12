import type { DashboardIndex, RunSnapshot, RunSummary } from '@aqf/core'
import {
  DataError,
  loadIndex,
  loadRun,
  previousRun,
  selectRun,
  trendRuns,
  type Fetcher,
} from '../utils/data'

export type LoadState = 'loading' | 'ready' | 'empty' | 'error'

/** Index + selected run snapshot, driven by the `?run=` query so a run can be linked. */
export function useDashboard(fetcher: Fetcher = (url) => $fetch(url)) {
  const route = useRoute()
  const base = useRuntimeConfig().app.baseURL
  const index = shallowRef<DashboardIndex | null>(null)
  const snapshot = shallowRef<RunSnapshot | null>(null)
  const state = ref<LoadState>('loading')
  const message = ref('')

  const selected = computed<RunSummary | undefined>(() =>
    index.value ? selectRun(index.value, route.query.run) : undefined,
  )
  const previous = computed(() =>
    index.value && selected.value ? previousRun(index.value, selected.value) : undefined,
  )
  const trend = computed(() => (index.value ? trendRuns(index.value) : []))

  const fail = (error: unknown) => {
    state.value = 'error'
    message.value = error instanceof DataError ? error.message : '데이터를 불러오지 못했습니다'
  }

  async function showRun(run: RunSummary | undefined) {
    if (!run) return
    try {
      snapshot.value = await loadRun(fetcher, base, run.id)
      state.value = 'ready'
    } catch (error) {
      fail(error)
    }
  }

  onMounted(async () => {
    try {
      index.value = await loadIndex(fetcher, base)
    } catch (error) {
      fail(error)
      return
    }
    if (!index.value || index.value.runs.length === 0) {
      state.value = 'empty'
      return
    }
    await showRun(selected.value)
  })
  watch(
    () => selected.value?.id,
    (id, old) => {
      if (id && old && id !== old) void showRun(selected.value)
    },
  )

  return { index, snapshot, selected, previous, trend, state, message }
}
