import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it } from 'vitest'
import MetricCard from '../../app/components/MetricCard.vue'
import StatusBadge from '../../app/components/StatusBadge.vue'
import TrendChart from '../../app/components/TrendChart.vue'

describe('MetricCard', () => {
  it('shows the value, a good delta and the target state', async () => {
    const card = await mountSuspended(MetricCard, {
      props: {
        label: 'Diff coverage',
        value: '91.0%',
        current: 91,
        previous: 88.5,
        target: '목표 ≥ 80%',
        goal: 'met',
      },
    })
    expect(card.find('dt').text()).toBe('Diff coverage')
    expect(card.find('.value').text()).toBe('91.0%')
    expect(card.find('.delta').text()).toContain('+2.5%p')
    expect(card.find('.delta').attributes('data-good')).toBe('true')
    expect(card.find('.target').text()).toBe('목표 ≥ 80% · 충족')
    expect(card.attributes('data-ok')).toBe('true')
  })

  it('marks a rise of failures as bad and hides the delta without a previous value', async () => {
    const worse = await mountSuspended(MetricCard, {
      props: {
        label: '실패',
        value: '2',
        current: 2,
        previous: 0,
        unit: '',
        lowerIsBetter: true,
        goal: 'missed',
        target: '0건',
      },
    })
    expect(worse.find('.delta').attributes('data-good')).toBe('false')
    expect(worse.find('.target').text()).toBe('0건 · 미달')

    const first = await mountSuspended(MetricCard, { props: { label: 'x', value: '1' } })
    expect(first.find('.delta').exists()).toBe(false)
    expect(first.find('.target').exists()).toBe(false)
    expect(first.attributes('data-ok')).toBeUndefined()
  })

  it('announces an unchanged value without a colour judgement', async () => {
    const same = await mountSuspended(MetricCard, {
      props: { label: 'x', value: '80%', current: 80, previous: 80 },
    })
    expect(same.find('.delta').text()).toContain('±0%p')
    expect(same.find('.delta').attributes('data-good')).toBeUndefined()
  })
})

describe('StatusBadge', () => {
  it.each([
    ['passed', '통과', 'good'],
    ['failed', '실패', 'bad'],
    ['partial', '일부', 'warn'],
    ['uncovered', '미커버', 'bad'],
    ['open', '미해결', 'bad'],
    ['mitigated', '완화됨', 'warn'],
    ['resolved', '해결됨', 'good'],
    ['skipped', '건너뜀', 'neutral'],
    ['something', 'something', 'neutral'],
  ])('%s → %s (%s)', async (status, label, tone) => {
    const badge = await mountSuspended(StatusBadge, { props: { status } })
    expect(badge.text()).toBe(label)
    expect(badge.attributes('data-tone')).toBe(tone)
  })
})

describe('TrendChart', () => {
  const props = {
    title: '라인 커버리지',
    labels: ['2026-12-09T01:00:00.000Z', '2026-12-10T01:00:00.000Z', '2026-12-11T01:00:00.000Z'],
    values: [80, null, 86.5],
  }

  it('describes the series for screen readers and shows the last value', async () => {
    const chart = await mountSuspended(TrendChart, { props })
    expect(chart.find('svg').attributes('aria-label')).toBe(
      '라인 커버리지: 최근 3회, 마지막 값 86.5%',
    )
    expect(chart.find('figcaption strong').text()).toBe('86.5%')
    expect(chart.findAll('circle')).toHaveLength(2)
    expect(chart.find('.threshold').exists()).toBe(false)
  })

  it('lists every value in a table, missing values as a dash', async () => {
    const chart = await mountSuspended(TrendChart, { props })
    const rows = chart.findAll('tbody tr').map((r) => r.findAll('td').map((c) => c.text()))
    expect(rows).toEqual([
      ['12.09 10:00', '80.0%'],
      ['12.10 10:00', '—'],
      ['12.11 10:00', '86.5%'],
    ])
  })

  it('draws a threshold line', async () => {
    const chart = await mountSuspended(TrendChart, { props: { ...props, threshold: 60 } })
    // 120 px high, 8 px padding: y = 8 + 104 − 0.6 × 104 = 49.6
    expect(chart.find('.threshold').attributes('y1')).toBe('49.6')
  })

  it('shows a dash when every value is missing', async () => {
    const chart = await mountSuspended(TrendChart, {
      props: { ...props, values: [null, null, null] },
    })
    expect(chart.find('figcaption strong').text()).toBe('—')
  })
})
