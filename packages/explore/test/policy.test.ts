import {
  blackboxEnvironmentSchema,
  checkEnvironment,
  observationSchema,
  type ResolvedEnvironment,
} from '@aqf/core'
import { describe, expect, it } from 'vitest'
import { GENERIC_INPUTS, candidates, describeAction } from '../src/index.ts'

function environment(): ResolvedEnvironment {
  const check = checkEnvironment(
    blackboxEnvironmentSchema.parse({ name: 'local', baseUrl: 'http://127.0.0.1:3100/' }),
    { denyHostPatterns: [] },
  )
  if (!check.ok) throw new Error(check.reasons.join())
  return check.environment
}

const observation = observationSchema.parse({
  url: 'http://127.0.0.1:3100/cart',
  title: 'Cart',
  snapshot: '',
  elements: [
    { ref: 'e1', role: 'link', name: 'Home', url: '/' },
    { ref: 'e2', role: 'link', name: 'Docs', url: 'https://docs.test/' },
    { ref: 'e3', role: 'link', name: 'Relative', url: 'help' },
    { ref: 'e4', role: 'spinbutton', name: '수량', value: '1' },
    { ref: 'e5', role: 'button', name: '결제하기' },
    { ref: 'e6', role: 'button', name: 'Save', disabled: true },
    { ref: 'e7', role: 'checkbox', name: 'Gift' },
    { ref: 'e8', role: 'heading', name: 'Cart' },
    { ref: 'e9', role: 'link', name: 'Odd', url: 'http://[::1' },
  ],
})

describe('candidates (deterministic policy)', () => {
  it('fills each input with the first class, then clicks, then the other classes, then reload and back', () => {
    const { candidates: list } = candidates(observation, 's', environment())
    const kinds = list.map((c) => `${c.action.kind}:${'ref' in c.action ? c.action.ref : ''}`)
    expect(kinds).toEqual([
      'fill:e4',
      'click:e1',
      'click:e3',
      'click:e7',
      ...GENERIC_INPUTS.slice(1).map(() => 'fill:e4'),
      'reload:',
      'back:',
    ])
    const fills = list.filter((c) => c.action.kind === 'fill')
    expect(fills.map((c) => (c.action as { value: string }).value)).toEqual([...GENERIC_INPUTS])
    expect(new Set(list.map((c) => c.signature)).size).toBe(list.length)
    expect(list[0]?.signature).toBe('s|fill|spinbutton|수량|text')
    expect(list.at(-1)).toEqual({ action: { kind: 'back' }, signature: 's|back|-|-|' })
  })

  it('reaches the clicks of a form with many inputs within a few steps (class by class)', () => {
    // 5 inputs × 10 classes used to come before any click: 50 steps without a new state, so
    // the run stopped at noProgressLimit (25) on a booking form (evals/coverage-lab).
    const form = observationSchema.parse({
      url: 'http://127.0.0.1:3100/reserve',
      title: 'Reserve',
      snapshot: '',
      elements: [
        ...['이름', '인원', '시간', '쿠폰', '메모'].map((name, i) => ({
          ref: `e${i + 1}`,
          role: 'textbox',
          name,
        })),
        { ref: 'e6', role: 'button', name: '예약하기' },
        { ref: 'e7', role: 'link', name: '내 예약', url: '/my' },
      ],
    })
    const { candidates: list } = candidates(form, 's', environment())
    const firstClick = list.findIndex((c) => c.action.kind === 'click')
    expect(firstClick).toBe(5)
    expect(list.slice(0, 5).map((c) => (c.action as { value: string }).value)).toEqual(
      Array(5).fill(GENERIC_INPUTS[0]),
    )
    // The second class follows the clicks, input by input.
    expect(list.slice(7, 12).map((c) => 'ref' in c.action && c.action.ref)).toEqual([
      'e1',
      'e2',
      'e3',
      'e4',
      'e5',
    ])
    expect(list.filter((c) => c.action.kind === 'fill')).toHaveLength(5 * GENERIC_INPUTS.length)
  })

  it('skips risky actions and links to other hosts, and says so', () => {
    const { skipped } = candidates(observation, 's', environment())
    expect(skipped).toEqual([
      { reason: 'foreign-link', detail: 'https://docs.test/' },
      { reason: 'risky-action', detail: 'button "결제하기"' },
      { reason: 'foreign-link', detail: 'http://[::1' },
    ])
  })

  it('allows risky actions only when asked, and uses the given inputs', () => {
    const { candidates: list, skipped } = candidates(observation, 's', environment(), {
      allowRisky: true,
      inputs: ['5'],
    })
    expect(list.map((c) => c.action.kind === 'click' && c.action.ref).filter(Boolean)).toEqual([
      'e1',
      'e3',
      'e5',
      'e7',
    ])
    expect(list.filter((c) => c.action.kind === 'fill')).toHaveLength(1)
    expect(skipped.map((s) => s.reason)).toEqual(['foreign-link', 'foreign-link'])
  })
})

describe('describeAction', () => {
  const el = { ref: 'e1', role: 'textbox', name: 'Email', disabled: false }
  it('writes one readable step per action', () => {
    expect(describeAction({ kind: 'navigate', path: '/cart' })).toBe('/cart 로 이동')
    expect(describeAction({ kind: 'click', ref: 'e1' }, el)).toBe('textbox "Email" 클릭')
    expect(describeAction({ kind: 'hover', ref: 'e1' }, el)).toBe('textbox "Email" 위에 마우스')
    expect(describeAction({ kind: 'fill', ref: 'e1', value: 'qa' }, el)).toBe(
      'textbox "Email" 에 "qa" 입력',
    )
    expect(describeAction({ kind: 'fill', ref: 'e1', value: 'a'.repeat(50) }, el)).toBe(
      `textbox "Email" 에 "${'a'.repeat(40)}…" 입력`,
    )
    expect(describeAction({ kind: 'fill', ref: 'e1', value: { secret: 'QA_PW' } }, el)).toBe(
      'textbox "Email" 에 비밀값 QA_PW 입력',
    )
    expect(describeAction({ kind: 'select', ref: 'e1', option: 'L' }, el)).toBe(
      'textbox "Email" 에서 "L" 선택',
    )
    expect(describeAction({ kind: 'press', key: 'Enter' })).toBe('Enter 키')
    expect(describeAction({ kind: 'back' })).toBe('뒤로 가기')
    expect(describeAction({ kind: 'reload' })).toBe('새로고침')
    expect(describeAction({ kind: 'wait', for: 'network-idle' })).toBe('network-idle 대기')
  })
})
