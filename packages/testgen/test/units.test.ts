import { describe, expect, it } from 'vitest'
import {
  countKills,
  createOllamaProvider,
  createOpenAICompatibleProvider,
  designJsonSchema,
  designTemplate,
  importSpecifier,
  isolatedStrykerConfig,
  isolatedVitestConfig,
  testSkeleton,
  unfence,
  type Fetch,
} from '../src/index.ts'

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, init })
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  }
  return { fetch, calls }
}

const options = {
  baseUrl: 'http://localhost:11434/',
  model: 'm',
  temperature: 0.2,
  timeoutMs: 1000,
}

describe('createOllamaProvider', () => {
  it('posts to /api/chat with format, temperature and num_ctx', async () => {
    const { fetch, calls } = fakeFetch(200, { message: { content: '{"ok":true}' } })
    const llm = createOllamaProvider({ ...options, contextLength: 16384, fetch })

    expect(await llm.complete({ system: 's', prompt: 'p', schema: { type: 'object' } })).toBe(
      '{"ok":true}',
    )
    expect(llm.name).toBe('ollama:m')
    expect(calls[0]?.url).toBe('http://localhost:11434/api/chat')
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      model: 'm',
      messages: [
        { role: 'system', content: 's' },
        { role: 'user', content: 'p' },
      ],
      stream: false,
      format: { type: 'object' },
      options: { temperature: 0.2, num_ctx: 16384 },
    })
  })

  it('explains HTTP errors and unreachable runtimes', async () => {
    await expect(
      createOllamaProvider({
        ...options,
        fetch: fakeFetch(404, 'model "m" not found').fetch,
      }).complete({
        system: '',
        prompt: '',
      }),
    ).rejects.toThrow('http://localhost:11434/api/chat answered 404: model "m" not found')

    const offline: Fetch = async () => {
      throw new TypeError('fetch failed')
    }
    await expect(
      createOllamaProvider({ ...options, fetch: offline }).complete({ system: '', prompt: '' }),
    ).rejects.toThrow(
      'cannot reach the local model at http://localhost:11434/api/chat: fetch failed. Is it running?',
    )
  })

  it('rejects an answer without content', async () => {
    const llm = createOllamaProvider({ ...options, fetch: fakeFetch(200, {}).fetch })
    await expect(llm.complete({ system: '', prompt: '' })).rejects.toThrow('no message content')
  })
})

describe('createOpenAICompatibleProvider', () => {
  it('posts chat completions with response_format and an optional key', async () => {
    const { fetch, calls } = fakeFetch(200, { choices: [{ message: { content: 'hi' } }] })
    const llm = createOpenAICompatibleProvider({
      ...options,
      baseUrl: 'http://localhost:1234',
      apiKey: 'k',
      fetch,
    })

    expect(await llm.complete({ system: 's', prompt: 'p', schema: { type: 'object' } })).toBe('hi')
    expect(calls[0]?.url).toBe('http://localhost:1234/v1/chat/completions')
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer k')
    expect(JSON.parse(String(calls[0]?.init.body)).response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'answer', strict: true, schema: { type: 'object' } },
    })
  })

  it('rejects an answer without choices', async () => {
    const llm = createOpenAICompatibleProvider({
      ...options,
      fetch: fakeFetch(200, { choices: [] }).fetch,
    })
    await expect(llm.complete({ system: '', prompt: '' })).rejects.toThrow('no message content')
  })
})

describe('helpers', () => {
  it('builds import specifiers relative to the test file', () => {
    const test = 'apps/web/test/generated/REQ-001.test.ts'
    expect(importSpecifier(test, 'apps/web/app/utils/cart.ts')).toBe('../../app/utils/cart')
    expect(importSpecifier(test, 'apps/web/app/components/Row.vue')).toBe(
      '../../app/components/Row.vue',
    )
    expect(importSpecifier(test, 'apps/web/test/generated/helper.ts')).toBe('./helper')
  })

  it('removes code fences only around the whole answer', () => {
    expect(unfence('```ts\nconst a = 1\n```')).toBe('const a = 1')
    expect(unfence('  {"a":1}  ')).toBe('{"a":1}')
    expect(unfence('const s = "```"')).toBe('const s = "```"')
  })

  it('counts kills, treating timeouts as detected and ignoring errors', () => {
    const json = JSON.stringify({
      files: {
        a: { mutants: [{ status: 'Killed' }, { status: 'Timeout' }, { status: 'Survived' }] },
        b: {
          mutants: [{ status: 'NoCoverage' }, { status: 'CompileError' }, { status: 'Ignored' }],
        },
      },
    })
    expect(countKills(json)).toEqual({ killed: 2, total: 4, score: 50 })
    expect(countKills('{"files":{}}')).toEqual({ killed: 0, total: 0, score: null })
  })

  it('isolates the generated test in temporary Vitest / Stryker configs', () => {
    expect(isolatedVitestConfig('test/generated/REQ-001.test.ts')).toContain(
      'include: ["test/generated/REQ-001.test.ts"]',
    )
    const stryker = JSON.parse(
      isolatedStrykerConfig(
        {
          $schema: 'x',
          mutate: ['app/**'],
          concurrency: 2,
          htmlReporter: { fileName: 'h' },
          vitest: { related: true },
        },
        ['app/utils/cart.ts'],
      ),
    )
    expect(stryker).toEqual({
      testRunner: 'vitest',
      plugins: ['@stryker-mutator/vitest-runner'],
      coverageAnalysis: 'perTest',
      mutate: ['app/utils/cart.ts'],
      concurrency: 2,
      vitest: { related: true, configFile: 'vitest.testgen.config.ts' },
      incremental: false,
      reporters: ['json', 'clear-text'],
      jsonReporter: { fileName: 'reports/testgen/mutation.json' },
      thresholds: { high: 75, low: 60, break: null },
    })
  })

  it('exposes a JSON schema for the design answer', () => {
    expect(designJsonSchema).toMatchObject({ type: 'object', required: ['cases'] })
  })
})

describe('offline templates', () => {
  const criteria = [
    { id: 'AC1', text: "it's | fine" },
    { id: 'AC2', text: 'two' },
  ]

  it('renders a design table to fill in', () => {
    const md = designTemplate('REQ-009', 'T', criteria)
    expect(md).toContain("| 1 | AC1 | | it's \\| fine | | |")
    expect(md).toContain('| 2 | AC2 | | two | | |')
  })

  it('renders a skeleton with one todo per criterion and escaped quotes', () => {
    const code = testSkeleton('REQ-009', 'T', criteria)
    expect(code).toContain("  it.todo('[REQ-009:AC1] it\\'s | fine')")
    expect(code).toContain("  it.todo('[REQ-009:AC2] two')")
  })
})
