import { describe, expect, it } from 'vitest'
import { completeCounting, estimateTokens, type LlmProvider } from '../src/index.ts'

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
