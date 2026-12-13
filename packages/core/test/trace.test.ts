import { matchesGlob } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  extractTraceIds,
  extractTraceRefs,
  inTraceScope,
  parseTraceTag,
  traceRefsOf,
} from '../src/index.ts'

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

describe('identifier form (docs/multiplatform.md §5)', () => {
  it('reads REQ_001_AC1 and INC_2026_001 inside identifiers', () => {
    expect(extractTraceRefs('test_REQ_001_AC1_rejectsZero()')).toEqual([
      { id: 'REQ-001', criterion: 'AC1' },
    ])
    expect(extractTraceRefs('REQ_012 covers it')).toEqual([{ id: 'REQ-012' }])
    expect(extractTraceRefs('test_INC_2026_001_keepsInteger')).toEqual([{ id: 'INC-2026-001' }])
  })

  it('ignores lookalikes', () => {
    expect(extractTraceRefs('PREREQ_001 and REQ_0012x and REQ_12 and INC_26_001')).toEqual([])
    expect(extractTraceRefs('INC_2026_0011')).toEqual([{ id: 'INC-2026-0011' }])
  })

  it('merges with the bracket form without duplicates', () => {
    expect(extractTraceRefs('[REQ-001:AC1] test_REQ_001_AC1')).toEqual([
      { id: 'REQ-001', criterion: 'AC1' },
    ])
  })

  it('accepts the identifier form as a tag but not other tags', () => {
    expect(parseTraceTag('REQ_001_AC2')).toEqual({ id: 'REQ-001', criterion: 'AC2' })
    expect(parseTraceTag('@INC_2026_003')).toEqual({ id: 'INC-2026-003' })
    expect(parseTraceTag('smoke REQ_001')).toBeUndefined()
    expect(parseTraceTag('slow')).toBeUndefined()
  })
})

describe('inTraceScope', () => {
  it('matches files in dot folders such as .maestro/ that globs skip', () => {
    expect(matchesGlob('apps/android/.maestro/a.yaml', 'apps/**')).toBe(false)
    expect(inTraceScope('apps/android/.maestro/a.yaml', ['apps/**'], matchesGlob)).toBe(true)
    expect(inTraceScope('apps/web/e2e/a.spec.ts', ['apps/**'], matchesGlob)).toBe(true)
    expect(inTraceScope('apps/android/.maestro/a.yaml', ['apps/*/.maestro/*'], matchesGlob)).toBe(
      true,
    )
  })

  it('still rejects files outside the globs', () => {
    expect(inTraceScope('packages/core/.x/a.ts', ['apps/**'], matchesGlob)).toBe(false)
    expect(inTraceScope('packages/a.ts', [], matchesGlob)).toBe(false)
  })
})
