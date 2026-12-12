<script setup lang="ts">
import { formatDateTime, formatPercent, runLabel, shortSha } from '../utils/format'

const { index, snapshot, selected, previous, trend, state, message } = useDashboard()

const m = computed(() => snapshot.value?.metrics)
const p = computed(() => previous.value?.metrics)
const gateFailures = computed(
  () => snapshot.value?.gate?.rules.filter((r) => r.status === 'failed') ?? [],
)
const trendLabels = computed(() => trend.value.map((r) => r.createdAt))
const series = (pick: (r: (typeof trend.value)[number]) => number | null) =>
  computed(() => trend.value.map(pick))
const coverageTrend = series((r) => r.metrics.lineCoverage)
const mutationTrend = series((r) => r.metrics.mutationScore)
const traceTrend = series((r) => r.metrics.criteriaCoverage)
const passRateTrend = series((r) =>
  r.metrics.tests === 0
    ? null
    : Math.round(((r.metrics.tests - r.metrics.failedTests) / r.metrics.tests) * 1000) / 10,
)

const selection = computed(() => {
  const s = m.value
  if (!s || s.selectedUnitTests === null || s.totalUnitTests === null) return '—'
  return `${s.selectedUnitTests} / ${s.totalUnitTests}`
})
const openIncidents = computed(
  () => snapshot.value?.incidents.filter((i) => i.status !== 'resolved').length ?? 0,
)

const router = useRouter()
function onSelect(event: Event) {
  const id = (event.target as HTMLSelectElement).value
  void router.replace({ query: { run: id } })
}
</script>

<template>
  <div class="page">
    <header class="top">
      <h1>QA 대시보드</h1>
      <div v-if="index && selected" class="run-picker">
        <label for="run">실행</label>
        <select id="run" :value="selected.id" @change="onSelect">
          <option v-for="r in index.runs" :key="r.id" :value="r.id">
            {{ runLabel(r) }} · {{ formatDateTime(r.createdAt) }} ·
            {{ r.passed === null ? '게이트 없음' : r.passed ? '통과' : '실패' }}
          </option>
        </select>
      </div>
      <nav v-if="state === 'ready'" aria-label="섹션">
        <a href="#gate">Gate</a>
        <a href="#trend">추세</a>
        <a href="#trace">추적성</a>
        <a href="#impact">변경 영향</a>
        <a href="#mutation">Mutation</a>
        <a href="#incidents">장애</a>
      </nav>
    </header>

    <main>
      <p v-if="state === 'loading'" role="status">불러오는 중…</p>
      <p v-else-if="state === 'empty'" role="status" data-testid="empty">
        아직 기록된 CI 실행이 없습니다. main 브랜치에서 CI가 한 번 끝나면 여기에 표시됩니다.
      </p>
      <p v-else-if="state === 'error'" role="alert">{{ message }}</p>

      <template v-else-if="snapshot && m">
        <section id="summary" aria-labelledby="summary-h">
          <h2 id="summary-h" class="sr-only">요약</h2>
          <p class="run-meta">
            <StatusBadge
              :status="snapshot.gate ? (snapshot.gate.passed ? 'passed' : 'failed') : 'skipped'"
            />
            <span>{{ runLabel(snapshot.run) }}</span>
            <code>{{ shortSha(snapshot.run.sha) }}</code>
            <span>{{ formatDateTime(snapshot.run.createdAt) }}</span>
            <a v-if="snapshot.run.url" :href="snapshot.run.url" rel="noopener noreferrer"
              >CI 실행 보기</a
            >
          </p>
          <dl class="metrics">
            <MetricCard
              label="테스트 통과"
              :value="`${m.tests - m.failedTests} / ${m.tests}`"
              :current="m.failedTests"
              :previous="p?.failedTests ?? null"
              unit=""
              :higher-is-better="false"
              target="실패 0건"
              :ok="m.failedTests === 0"
            />
            <MetricCard
              label="Diff coverage"
              :value="formatPercent(m.diffCoverage)"
              :current="m.diffCoverage"
              :previous="p?.diffCoverage ?? null"
              target="목표 ≥ 80%"
              :ok="m.diffCoverage === null ? null : m.diffCoverage >= 80"
            />
            <MetricCard
              label="라인 커버리지"
              :value="formatPercent(m.lineCoverage)"
              :current="m.lineCoverage"
              :previous="p?.lineCoverage ?? null"
            />
            <MetricCard
              label="Mutation score"
              :value="formatPercent(m.mutationScore)"
              :current="m.mutationScore"
              :previous="p?.mutationScore ?? null"
              target="목표 ≥ 60%"
              :ok="m.mutationScore === null ? null : m.mutationScore >= 60"
            />
            <MetricCard
              label="AC 추적성"
              :value="formatPercent(m.criteriaCoverage)"
              :current="m.criteriaCoverage"
              :previous="p?.criteriaCoverage ?? null"
              target="목표 ≥ 90%"
              :ok="m.criteriaCoverage === null ? null : m.criteriaCoverage >= 90"
            />
            <MetricCard label="선택된 unit 테스트" :value="selection" />
            <MetricCard
              label="Flaky"
              :value="String(m.flakyTests)"
              :current="m.flakyTests"
              :previous="p?.flakyTests ?? null"
              unit=""
              :higher-is-better="false"
            />
            <MetricCard
              label="미해결 장애"
              :value="String(openIncidents)"
              :ok="openIncidents === 0"
              target="장애 문서 기준"
            />
          </dl>
        </section>

        <section id="gate" aria-labelledby="gate-h">
          <h2 id="gate-h">Quality Gate</h2>
          <p v-if="!snapshot.gate">이 실행에는 Gate 결과가 없습니다.</p>
          <template v-else>
            <p v-if="gateFailures.length > 0" class="callout" data-tone="bad">
              실패 규칙: {{ gateFailures.map((r) => r.id).join(', ') }}
            </p>
            <ul class="rows" data-testid="gate-rules">
              <li v-for="rule in snapshot.gate.rules" :key="rule.id">
                <StatusBadge :status="rule.status" />
                <span class="row-main"
                  ><strong>{{ rule.id }}</strong> {{ rule.title }}</span
                >
                <span class="row-sub"
                  >{{ rule.summary
                  }}<template v-if="rule.level === 'warn'"> · 경고 수준</template></span
                >
              </li>
            </ul>
          </template>
        </section>

        <section id="trend" aria-labelledby="trend-h">
          <h2 id="trend-h">추세 (main)</h2>
          <p v-if="trend.length < 2">추세는 main 실행이 2회 이상 쌓이면 표시됩니다.</p>
          <div v-else class="charts">
            <TrendChart
              title="테스트 통과율"
              :labels="trendLabels"
              :values="passRateTrend"
              :threshold="100"
            />
            <TrendChart title="라인 커버리지" :labels="trendLabels" :values="coverageTrend" />
            <TrendChart
              title="Mutation score"
              :labels="trendLabels"
              :values="mutationTrend"
              :threshold="60"
            />
            <TrendChart
              title="AC 추적성"
              :labels="trendLabels"
              :values="traceTrend"
              :threshold="90"
            />
          </div>
        </section>

        <section id="trace" aria-labelledby="trace-h">
          <h2 id="trace-h">요구사항 추적성</h2>
          <p v-if="snapshot.requirements.length === 0">이 실행에는 추적성 결과가 없습니다.</p>
          <div v-for="req in snapshot.requirements" :key="req.id" class="card req">
            <h3>
              <StatusBadge :status="req.status" />
              {{ req.id }} {{ req.title }}
              <span class="priority">{{ req.priority }}</span>
            </h3>
            <ul class="rows">
              <li v-for="c in req.criteria" :key="c.id">
                <StatusBadge :status="c.status" />
                <span class="row-main"
                  ><strong>{{ c.id }}</strong> {{ c.text }}</span
                >
                <span class="row-sub">테스트 {{ c.tests }}개</span>
              </li>
            </ul>
          </div>
        </section>

        <section id="impact" aria-labelledby="impact-h">
          <h2 id="impact-h">변경 영향</h2>
          <p v-if="!snapshot.impact">이 실행에는 영향 분석 결과가 없습니다.</p>
          <dl v-else class="facts">
            <div>
              <dt>변경 파일</dt>
              <dd>{{ snapshot.impact.changedFiles }}개</dd>
            </div>
            <div>
              <dt>전체 실행(fail-safe)</dt>
              <dd>{{ snapshot.impact.fullRun ? '예' : '아니요' }}</dd>
            </div>
            <div>
              <dt>unit 선택</dt>
              <dd>{{ selection }} ({{ snapshot.impact.unitMode }})</dd>
            </div>
            <div>
              <dt>E2E 선택</dt>
              <dd>
                {{ snapshot.impact.selectedSpecs }} / {{ snapshot.impact.totalSpecs ?? '—' }} ({{
                  snapshot.impact.e2eMode
                }})
              </dd>
            </div>
            <div>
              <dt>영향 받은 요구사항</dt>
              <dd>{{ snapshot.impact.requirements.join(', ') || '없음' }}</dd>
            </div>
          </dl>
        </section>

        <section id="mutation" aria-labelledby="mutation-h">
          <h2 id="mutation-h">Mutation (점수 낮은 파일 순)</h2>
          <p v-if="snapshot.mutation.length === 0">이 실행에서 측정한 mutation이 없습니다.</p>
          <ul v-else class="rows" data-testid="mutation-files">
            <li v-for="f in snapshot.mutation.slice(0, 15)" :key="f.path">
              <span class="row-main"
                ><code>{{ f.path }}</code></span
              >
              <span class="row-sub"
                >{{ formatPercent(f.score) }} · 탐지 {{ f.detected }} / 생존
                {{ f.undetected }}</span
              >
            </li>
          </ul>
        </section>

        <section id="incidents" aria-labelledby="incidents-h">
          <h2 id="incidents-h">장애 회귀</h2>
          <p v-if="snapshot.incidents.length === 0">등록된 장애가 없습니다.</p>
          <ul v-else class="rows" data-testid="incidents">
            <li v-for="inc in snapshot.incidents" :key="inc.id">
              <StatusBadge :status="inc.status" />
              <span class="row-main"
                ><strong>{{ inc.id }}</strong> {{ inc.title }}</span
              >
              <span class="row-sub">
                {{ inc.severity }} · {{ inc.occurredAt }} ·
                <template v-if="inc.tests.length === 0">회귀 테스트 없음</template>
                <template v-else>
                  회귀 테스트 {{ inc.tests.filter((t) => t.status === 'passed').length }}/{{
                    inc.tests.length
                  }}
                  통과
                </template>
              </span>
            </li>
          </ul>
          <template v-if="snapshot.flaky.length > 0">
            <h3>Flaky 테스트</h3>
            <ul class="rows" data-testid="flaky">
              <li v-for="t in snapshot.flaky" :key="`${t.filePath}:${t.name}`">
                <span class="row-main">{{ t.name }}</span>
                <span class="row-sub"
                  ><code>{{ t.filePath ?? '' }}</code></span
                >
              </li>
            </ul>
          </template>
        </section>
      </template>
    </main>
  </div>
</template>
