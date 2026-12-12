import { describe, expect, it } from 'vitest'
import { extractTraceIds, extractTraceRefs, parseTraceTag, traceRefsOf } from '../src/index.ts'

describe('extractTraceRefs', () => {
  it.each([
    ['[REQ-001] quantity accepts 1', [{ id: 'REQ-001' }]],
    ['[REQ-001:AC2] rejects 0', [{ id: 'REQ-001', criterion: 'AC2' }]],
    ['cart total @REQ-002:AC3', [{ id: 'REQ-002', criterion: 'AC3' }]],
    ['regression @INC-2026-001 keeps total', [{ id: 'INC-2026-001' }]],
    ['comma after @REQ-001, then text', [{ id: 'REQ-001' }]],
    [
      '[REQ-001:AC1] [REQ-002:AC1] both',
      [
        { id: 'REQ-001', criterion: 'AC1' },
        { id: 'REQ-002', criterion: 'AC1' },
      ],
    ],
    [
      '[REQ-001] and [REQ-001:AC1] are different refs',
      [{ id: 'REQ-001' }, { id: 'REQ-001', criterion: 'AC1' }],
    ],
    ['[REQ-001:AC1] [REQ-001:AC1] duplicated', [{ id: 'REQ-001', criterion: 'AC1' }]],
    ['[REQ-001:ACX] malformed criterion', []],
    ['REQ-001 without marker', []],
    ['no ids here', []],
  ])('%s', (title, expected) => {
    expect(extractTraceRefs(title)).toEqual(expected)
  })
})

describe('parseTraceTag', () => {
  it.each([
    ['REQ-001', { id: 'REQ-001' }],
    ['@REQ-001', { id: 'REQ-001' }],
    ['@REQ-001:AC2', { id: 'REQ-001', criterion: 'AC2' }],
    [' INC-2026-001 ', { id: 'INC-2026-001' }],
  ])('%s', (tag, expected) => {
    expect(parseTraceTag(tag)).toEqual(expected)
  })

  it.each(['smoke', '@slow', 'REQ-001:AC', 'xREQ-001'])('ignores %s', (tag) => {
    expect(parseTraceTag(tag)).toBeUndefined()
  })
})

describe('traceRefsOf', () => {
  it('merges title and tag references without duplicates', () => {
    const refs = traceRefsOf({
      name: '[REQ-001:AC1] accepts 1',
      tags: ['REQ-001:AC1', 'REQ-002', 'smoke'],
    })

    expect(refs).toEqual([{ id: 'REQ-001', criterion: 'AC1' }, { id: 'REQ-002' }])
  })

  it('works without tags', () => {
    expect(traceRefsOf({ name: '@INC-2026-001 x' })).toEqual([{ id: 'INC-2026-001' }])
  })
})

describe('extractTraceIds', () => {
  it('drops criteria and duplicates', () => {
    expect(extractTraceIds('[REQ-001:AC1] [REQ-001:AC2] @INC-2026-001')).toEqual([
      'REQ-001',
      'INC-2026-001',
    ])
  })
})
