import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../../app/app.vue'
import { INDEX, RUNS, snapshotOf } from '../fixtures/data'

// Every data file the page may request, served from the fixtures.
function serve(index: unknown = INDEX) {
  registerEndpoint('/data/index.json', () => index)
  for (const run of Object.values(RUNS)) {
    registerEndpoint(`/data/runs/${run.id}.json`, () => snapshotOf(run))
  }
}

async function mountPage(route = '/') {
  const page = await mountSuspended(App, { route })
  // Data loads after mount; wait until the page left the loading state.
  await vi.waitFor(() => {
    if (
      page.find('main [role="status"]').exists() &&
      !page.find('[data-testid="empty"]').exists()
    ) {
      throw new Error('still loading')
    }
    if (!page.find('main').text()) throw new Error('not rendered')
  })
  return page
}

describe('dashboard page', () => {
  afterEach(() => {
    serve()
  })

  it('opens the newest main run with deltas against the previous main run', async () => {
    serve()
    const page = await mountPage()

    expect(page.find('select#run').element).toBeDefined()
    expect((page.find('select#run').element as HTMLSelectElement).value).toBe(RUNS.latestMain.id)
    const cards = page.findAll('.metric')
    const coverage = cards.find((c) => c.find('dt').text() === '라인 커버리지')
    expect(coverage?.find('.value').text()).toBe('86.5%')
    expect(coverage?.find('.delta').text()).toContain('+1.5%p')
    const mutation = cards.find((c) => c.find('dt').text() === 'Mutation score')
    expect(mutation?.find('.delta').attributes('data-good')).toBe('false')
  })

  it('shows gate rules, traceability, impact, mutation and incidents of the run', async () => {
    serve()
    const page = await mountPage()
    const text = (selector: string) => page.find(selector).text()

    expect(page.findAll('[data-testid="gate-rules"] li')).toHaveLength(3)
    expect(text('#trace')).toContain(snapshotOf(RUNS.latestMain).requirements[0]?.title ?? '?')
    expect(text('#impact')).toContain('12 / 40 (selected)')
    expect(page.findAll('[data-testid="mutation-files"] li')[0]?.text()).toContain('55.5%')
    const incidents = page.findAll('[data-testid="incidents"] li')
    expect(incidents[0]?.text()).toContain('회귀 테스트 1/1 통과')
    expect(incidents[1]?.text()).toContain('회귀 테스트 없음')
    expect(text('.top nav')).toContain('Gate')
    const openCard = page.findAll('.metric').find((c) => c.find('dt').text() === '미해결 장애')
    expect(openCard?.find('.value').text()).toBe('1')
  })

  it('draws trends from main runs only', async () => {
    serve()
    const page = await mountPage()
    const charts = page.findAll('#trend figure')
    expect(charts).toHaveLength(4)
    // 3 main runs; the oldest has no line coverage.
    const coverage = charts.find((c) => c.find('figcaption span').text() === '라인 커버리지')
    expect(coverage?.findAll('circle')).toHaveLength(2)
  })

  it('opens the run given in ?run= and lists failed gate rules', async () => {
    serve()
    const page = await mountPage(`/?run=${RUNS.pr.id}`)
    expect(page.find('.run-meta').text()).toContain('PR #12')
    expect(page.find('.callout').text()).toBe('실패 규칙: G2, G5')
  })

  it('explains that there is no data before the first CI run', async () => {
    serve({ ...INDEX, runs: [] })
    const page = await mountPage()
    expect(page.find('[data-testid="empty"]').exists()).toBe(true)
  })

  it('shows an alert for invalid data', async () => {
    serve({ schemaVersion: 1, runs: 'broken' })
    const page = await mountPage()
    expect(page.find('[role="alert"]').text()).toBe('index.json 형식이 올바르지 않습니다')
  })
})
