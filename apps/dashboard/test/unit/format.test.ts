import { describe, expect, it } from 'vitest'
import {
  atLeast,
  compareMetric,
  formatDateTime,
  formatMinutes,
  formatPercent,
  goal,
  policyLabel,
  runLabel,
  shortSha,
} from '../../app/utils/format'

describe('formatPercent', () => {
  it.each([
    [87.54, '87.5%'],
    [100, '100.0%'],
    [0, '0.0%'],
    [null, '—'],
    [undefined, '—'],
  ])('%s → %s', (value, expected) => {
    expect(formatPercent(value)).toBe(expected)
  })
})

describe('compareMetric', () => {
  it('reports a rise as good when higher is better', () => {
    expect(compareMetric(86.5, 85)).toEqual({ text: '+1.5%p', trend: 'up', good: true })
  })

  it('reports a fall as bad when higher is better', () => {
    expect(compareMetric(70, 74)).toEqual({ text: '-4%p', trend: 'down', good: false })
  })

  it('inverts the judgement when lower is better (failed tests)', () => {
    expect(compareMetric(2, 0, { unit: '', higherIsBetter: false })).toEqual({
      text: '+2',
      trend: 'up',
      good: false,
    })
    expect(compareMetric(0, 3, { unit: '', higherIsBetter: false })).toEqual({
      text: '-3',
      trend: 'down',
      good: true,
    })
  })

  it('treats differences below 0.05 as no change', () => {
    expect(compareMetric(85.02, 85)).toEqual({ text: '±0%p', trend: 'flat', good: null })
  })

  it('has nothing to compare when a value is missing', () => {
    expect(compareMetric(null, 85)).toBeNull()
    expect(compareMetric(85, undefined)).toBeNull()
  })
})

describe('formatDateTime', () => {
  it('shows KST month.day hour:minute', () => {
    expect(formatDateTime('2026-12-12T15:05:00.000Z')).toBe('12.13 00:05')
    expect(formatDateTime('2026-01-02T03:04:00.000Z')).toBe('01.02 12:04')
  })

  it('returns a dash for invalid input', () => {
    expect(formatDateTime('not a date')).toBe('—')
  })
})

describe('labels', () => {
  it('shortens shas to 7 characters', () => {
    expect(shortSha('abcdef0123456')).toBe('abcdef0')
  })

  it('names PR runs, nightly runs and branch runs', () => {
    expect(runLabel({ ref: 'feature/x', pr: 12, event: 'pull_request' })).toBe('PR #12')
    expect(runLabel({ ref: 'main', event: 'schedule' })).toBe('main (nightly)')
    expect(runLabel({ ref: 'main', event: 'push' })).toBe('main')
  })
})

describe('goal / atLeast', () => {
  it('turns a judgement into a card goal', () => {
    expect(goal(true)).toBe('met')
    expect(goal(false)).toBe('missed')
    expect(goal(null)).toBeUndefined()
  })

  it('compares against a minimum, inclusive, with nothing to judge for missing values', () => {
    expect(atLeast(80, 80)).toBe('met')
    expect(atLeast(79.9, 80)).toBe('missed')
    expect(atLeast(null, 80)).toBeUndefined()
  })
})

describe('formatMinutes / policyLabel (track B6)', () => {
  it('rounds wall time to minutes', () => {
    expect(formatMinutes(5_978_000)).toBe('100분')
    expect(formatMinutes(89_999)).toBe('1분')
    expect(formatMinutes(29_999)).toBe('1분 미만')
    expect(formatMinutes(60_000 * 1500)).toBe('1,500분')
  })

  it('names the policies', () => {
    expect(policyLabel('deterministic')).toBe('결정적 정책 (LLM 없음)')
    expect(policyLabel('llm')).toBe('LLM 정책 (로컬 모델)')
    expect(policyLabel('other')).toBe('other')
  })
})
