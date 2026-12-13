import { observationSchema } from '@aqf/core'
import { describe, expect, it } from 'vitest'
import {
  abstractState,
  actionSignature,
  inLoop,
  inputClass,
  normalizeName,
  routePattern,
} from '../src/index.ts'

const page = (
  url: string,
  elements: { role: string; name: string; disabled?: boolean }[],
  dialog = false,
) =>
  observationSchema.parse({
    url,
    title: 't',
    snapshot: '',
    elements: elements.map((e, i) => ({ ref: `e${i + 1}`, ...e })),
    events: dialog ? [{ kind: 'dialog', type: 'alert', message: 'x' }] : [],
  })

describe('routePattern', () => {
  it('replaces ids and keeps sorted query keys without values', () => {
    expect(routePattern('http://h/products/123/reviews/9')).toBe('/products/:id/reviews/:id')
    expect(routePattern('http://h/o/3f2504e0-4f89-11d3-9a0c-0305e82c3301')).toBe('/o/:id')
    expect(routePattern('http://h/c/0123456789abcdef01')).toBe('/c/:id')
    expect(routePattern('http://h/c/abc')).toBe('/c/abc')
    expect(routePattern('http://h/s?q=shoes&a=1&q=2')).toBe('/s?a&q')
    expect(routePattern('http://h/')).toBe('/')
    expect(routePattern('not a url')).toBe('not a url')
  })
})

describe('normalizeName', () => {
  it('turns numbers into # and squeezes spaces', () => {
    expect(normalizeName('  Total   1,200.50원 (3) ')).toBe('Total #원 (#)')
  })
})

describe('abstractState', () => {
  const base = [
    { role: 'link', name: 'Home' },
    { role: 'button', name: 'Add 1' },
  ]

  it('is stable across numbers, ids and list length beyond two rows', () => {
    const a = abstractState(page('http://h/p/1', base))
    expect(
      abstractState(
        page('http://h/p/2', [
          { role: 'link', name: 'Home' },
          { role: 'button', name: 'Add 7' },
        ]),
      ),
    ).toBe(a)
    const rows = (n: number) =>
      Array.from({ length: n }, () => ({ role: 'button', name: 'Remove' }))
    expect(abstractState(page('http://h/', rows(3)))).toBe(
      abstractState(page('http://h/', rows(9))),
    )
    expect(abstractState(page('http://h/', rows(1)))).not.toBe(
      abstractState(page('http://h/', rows(2))),
    )
    expect(a).toMatch(/^[0-9a-f]{12}$/)
  })

  it('changes with the route, the elements, their enabled state and an open dialog', () => {
    const a = abstractState(page('http://h/p/1', base))
    expect(abstractState(page('http://h/q/1', base))).not.toBe(a)
    expect(
      abstractState(page('http://h/p/1', [base[0] as { role: string; name: string }])),
    ).not.toBe(a)
    expect(
      abstractState(
        page('http://h/p/1', [
          base[0] as { role: string; name: string },
          { role: 'button', name: 'Add 1', disabled: true },
        ]),
      ),
    ).not.toBe(a)
    expect(abstractState(page('http://h/p/1', base, true))).not.toBe(a)
  })
})

describe('inputClass', () => {
  it.each([
    ['', 'empty'],
    ['   ', 'blank'],
    ['-1', 'negative'],
    ['0', 'zero'],
    ['000', 'zero'],
    ['42', 'small-int'],
    ['999999', 'small-int'],
    ['1234567', 'large-int'],
    ['1.5', 'decimal'],
    ['-0,5', 'decimal'],
    ['<b>', 'markup'],
    ["it's", 'markup'],
    ['a'.repeat(101), 'long'],
    ['a'.repeat(100), 'text'],
    ['hello', 'text'],
  ])('%j → %s', (value, expected) => {
    expect(inputClass(value)).toBe(expected)
  })
})

describe('actionSignature', () => {
  const button = { role: 'button', name: 'Add 3' }
  it('groups by state, kind, element and input class', () => {
    expect(actionSignature('s', { kind: 'click', ref: 'e1' }, button)).toBe('s|click|button|Add #|')
    expect(actionSignature('s', { kind: 'fill', ref: 'e1', value: '5' }, button)).toBe(
      actionSignature('s', { kind: 'fill', ref: 'e9', value: '7' }, button),
    )
    expect(
      actionSignature('s', { kind: 'fill', ref: 'e1', value: { secret: 'QA_PW' } }, button),
    ).toBe('s|fill|button|Add #|secret')
    expect(actionSignature('s', { kind: 'navigate', path: '/p/1?x=2' })).toBe(
      's|navigate|-|-|/p/:id?x',
    )
    expect(actionSignature('s', { kind: 'select', ref: 'e1', option: 'L' }, button)).toBe(
      's|select|button|Add #|L',
    )
    expect(actionSignature('s', { kind: 'press', key: 'Enter' })).toBe('s|press|-|-|Enter')
    expect(actionSignature('s', { kind: 'wait', for: 'dialog' })).toBe('s|wait|-|-|dialog')
    expect(actionSignature('s', { kind: 'back' })).toBe('s|back|-|-|')
  })
})

describe('inLoop', () => {
  it('detects 2- and 3-state cycles repeated three times', () => {
    expect(inLoop(['x', 'a', 'b', 'a', 'b', 'a', 'b'])).toBe(true)
    expect(inLoop(['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b', 'c'])).toBe(true)
    expect(inLoop(['a', 'b', 'a', 'b'])).toBe(false)
    expect(inLoop(['a', 'b', 'a', 'b'], 2)).toBe(true)
  })

  it('does not call staying on one page or making progress a loop', () => {
    expect(inLoop(['a', 'a', 'a', 'a', 'a', 'a', 'a'])).toBe(false)
    expect(inLoop(['a', 'b', 'c', 'd', 'e', 'f'])).toBe(false)
    expect(inLoop(['a', 'a', 'b', 'a', 'a', 'b', 'a', 'a', 'b'])).toBe(false)
    expect(inLoop([])).toBe(false)
  })
})
