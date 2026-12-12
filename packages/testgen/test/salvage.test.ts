import { describe, expect, it } from 'vitest'
import { matchParen, removeTests, vitestOutcome } from '../src/index.ts'

const FILE = [
  "import { describe, expect, it } from 'vitest'",
  '',
  "describe('x', () => {",
  "  it('[REQ-001:AC1] keeps', () => {",
  '    expect(f(")")).toBe("}") // tricky ) }',
  '  })',
  '',
  "  it('[REQ-001:AC2] drops it\\'s', async () => {",
  '    /* ( */ expect(await g({ a: [1, 2] })).toEqual(`t ${1}`)',
  '  });',
  '',
  '  test(`[REQ-001:AC3] drops too`, () => expect(1).toBe(2))',
  "  it('[REQ-001:AC4] stays', () => {})",
  '})',
  '',
].join('\n')

describe('removeTests', () => {
  it('removes whole test calls by title, ignoring brackets in strings and comments', () => {
    const { code, removed } = removeTests(
      FILE,
      new Set(["[REQ-001:AC2] drops it's", '[REQ-001:AC3] drops too', 'missing']),
    )
    expect(removed).toEqual(["[REQ-001:AC2] drops it's", '[REQ-001:AC3] drops too'])
    expect(code).toBe(
      [
        "import { describe, expect, it } from 'vitest'",
        '',
        "describe('x', () => {",
        "  it('[REQ-001:AC1] keeps', () => {",
        '    expect(f(")")).toBe("}") // tricky ) }',
        '  })',
        '',
        "  it('[REQ-001:AC4] stays', () => {})",
        '})',
        '',
      ].join('\n'),
    )
  })

  it('leaves titles built with ${} and unknown titles alone', () => {
    const code = 'it(`[REQ-001:AC1] ${x}`, () => {})\n'
    expect(removeTests(code, new Set(['[REQ-001:AC1] ${x}']))).toEqual({ code, removed: [] })
  })

  it('finds the closing parenthesis or reports -1', () => {
    expect(matchParen('f(a, ")", [1])', 1)).toBe(14)
    expect(matchParen('f(a', 1)).toBe(-1)
  })
})

describe('vitestOutcome', () => {
  it('splits passed and failed titles with the first failure line', () => {
    const json = JSON.stringify({
      testResults: [
        {
          assertionResults: [
            { title: 'a', status: 'passed' },
            { title: 'b', status: 'failed', failureMessages: ['AssertionError: x\n    at y'] },
            { title: 'c', status: 'skipped' },
          ],
        },
      ],
    })
    expect(vitestOutcome(json)).toEqual({
      passed: ['a'],
      failed: [{ title: 'b', message: 'AssertionError: x' }],
    })
    expect(vitestOutcome('{}')).toEqual({ passed: [], failed: [] })
  })
})
