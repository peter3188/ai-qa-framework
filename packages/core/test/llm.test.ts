import { describe, expect, it } from 'vitest'
import {
  completeCounting,
  estimateTokens,
  testDesignSchema,
  testTechniqueSchema,
  testgenReportSchema,
  type LlmProvider,
} from '../src/index.ts'

const request = { system: 'abcd', prompt: 'efghijkl' }

describe('completeCounting', () => {
  it('uses the counts the runtime reports', async () => {
    const provider: LlmProvider = {
      name: 'fake',
      complete: async () => 'unused',
      completeWithUsage: async () => ({
        text: '{"a":1}',
        usage: { input: 120, output: 7, estimated: false },
      }),
    }
    expect(await completeCounting(provider, request)).toEqual({
      text: '{"a":1}',
      usage: { input: 120, output: 7, estimated: false },
    })
  })

  it('estimates ~4 characters a token when the runtime reports nothing', async () => {
    const provider: LlmProvider = { name: 'fake', complete: async () => '12345' }
    expect(await completeCounting(provider, request)).toEqual({
      text: '12345',
      usage: { input: 1 + 2, output: 2, estimated: true },
    })
  })

  it('estimateTokens rounds up', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('a')).toBe(1)
    expect(estimateTokens('abcdefgh')).toBe(2)
  })
})

describe('test design schemas (CLAUDE.md: design before code)', () => {
  const row = {
    criterion: 'AC12',
    technique: 'boundary-value',
    description: '상한 바로 위',
    input: '100',
    expected: '오류를 표시한다',
  }

  it('knows the techniques of §4.3, exploratory included', () => {
    expect(testTechniqueSchema.options).toEqual([
      'equivalence-partitioning',
      'boundary-value',
      'decision-table',
      'state-transition',
      'error-guessing',
      'exploratory',
    ])
    expect(testTechniqueSchema.safeParse('guessing').success).toBe(false)
  })

  it('accepts a design with at least one well-formed row', () => {
    expect(testDesignSchema.parse({ cases: [row] })).toEqual({ cases: [row] })
    expect(testDesignSchema.safeParse({ cases: [] }).success).toBe(false)
    expect(testDesignSchema.safeParse({}).success).toBe(false)
  })

  it('rejects rows with a malformed criterion or empty text', () => {
    for (const criterion of ['REQ-001:AC1', 'AC', 'ACx', 'AC1 ', 'xAC1']) {
      expect(
        testDesignSchema.safeParse({ cases: [{ ...row, criterion }] }).success,
        criterion,
      ).toBe(false)
    }
    expect(testDesignSchema.safeParse({ cases: [{ ...row, description: '' }] }).success).toBe(false)
    expect(testDesignSchema.safeParse({ cases: [{ ...row, expected: '' }] }).success).toBe(false)
    expect(testDesignSchema.safeParse({ cases: [{ ...row, description: 'ab' }] }).success).toBe(
      true,
    )
  })

  it('reports default dropped tests and validate attempt stages', () => {
    const report = testgenReportSchema.parse({
      generatedAt: 't',
      requirement: 'REQ-001',
      provider: 'ollama:m',
      accepted: true,
      testFile: 'a.test.ts',
      designFile: 'design.md',
      design: null,
      uncoveredCriteria: [],
      attempts: [{ attempt: 1, stage: 'done', passed: true }],
      mutation: null,
      durationMs: 1,
    })
    expect(report.droppedTests).toEqual([])
    expect(
      testgenReportSchema.safeParse({
        ...report,
        attempts: [{ attempt: 0, stage: 'done', passed: true }],
      }).success,
    ).toBe(false)
    expect(
      testgenReportSchema.safeParse({
        ...report,
        attempts: [{ attempt: 1, stage: 'compile', passed: true }],
      }).success,
    ).toBe(false)
    expect(testgenReportSchema.safeParse({ ...report, durationMs: -1 }).success).toBe(false)
  })
})
