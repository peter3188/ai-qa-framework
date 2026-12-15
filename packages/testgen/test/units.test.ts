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

/** Response whose body arrives in the given chunks (lines may be split across chunks). */
const streamOf = (parts: string[]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const part of parts) controller.enqueue(new TextEncoder().encode(part))
        controller.close()
      },
    }),
  )

function fakeFetch(status: number, parts: string[]) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, init })
    return status === 200 ? streamOf(parts) : new Response(parts.join(''), { status })
  }
  return { fetch, calls }
}

const options = {
  baseUrl: 'http://localhost:11434/',
  model: 'm',
  temperature: 0.2,
  timeoutMs: 1000,
}
const ndjson = (...contents: string[]) =>
  contents.map((content) => `${JSON.stringify({ message: { content }, done: false })}\n`)

describe('createOllamaProvider', () => {
  it('reports the token counts of the final NDJSON line, and sends think when set', async () => {
    const { fetch, calls } = fakeFetch(200, [
      ...ndjson('{"candidateId":"c2"}'),
      '{"done":true,"prompt_eval_count":812,"eval_count":9}\n',
    ])
    const llm = createOllamaProvider({ ...options, think: false, fetch })
    expect(await llm.completeWithUsage?.({ system: 's', prompt: 'p' })).toEqual({
      text: '{"candidateId":"c2"}',
      usage: { input: 812, output: 9, estimated: false },
    })
    expect(JSON.parse(String(calls[0]?.init.body)).think).toBe(false)
  })

  it('estimates the usage when Ollama sends no counts', async () => {
    const { fetch, calls } = fakeFetch(200, [...ndjson('12345678'), '{"done":true}'])
    const llm = createOllamaProvider({ ...options, fetch })
    expect(await llm.completeWithUsage?.({ system: 'ssss', prompt: 'pppp' })).toEqual({
      text: '12345678',
      usage: { input: 2, output: 2, estimated: true },
    })
    expect('think' in JSON.parse(String(calls[0]?.init.body))).toBe(false)
  })

  it('streams /api/chat with format, temperature and num_ctx and joins the chunks', async () => {
    const parts = ndjson('{"ok"', ':true}')
    // Split one NDJSON line across two network chunks.
    const { fetch, calls } = fakeFetch(200, [
      parts[0]!.slice(0, 10),
      parts[0]!.slice(10),
      parts[1]!,
      '{"done":true}',
    ])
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
      stream: true,
      format: { type: 'object' },
      options: { temperature: 0.2, num_ctx: 16384 },
    })
  })

  it('keeps multi-byte characters split across chunks', async () => {
    const bytes = new TextEncoder().encode(ndjson('한글')[0])
    const fetch: Fetch = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.slice(0, 25))
            controller.enqueue(bytes.slice(25))
            controller.close()
          },
        }),
      )
    expect(
      await createOllamaProvider({ ...options, fetch }).complete({ system: '', prompt: '' }),
    ).toBe('한글')
  })

  it('explains HTTP errors, stream errors and unreachable runtimes', async () => {
    await expect(
      createOllamaProvider({
        ...options,
        fetch: fakeFetch(404, ['model "m" not found']).fetch,
      }).complete({
        system: '',
        prompt: '',
      }),
    ).rejects.toThrow('http://localhost:11434/api/chat answered 404: model "m" not found')

    const failing = fakeFetch(200, ['{"error":"model requires more system memory"}\n']).fetch
    await expect(
      createOllamaProvider({ ...options, fetch: failing }).complete({ system: '', prompt: '' }),
    ).rejects.toThrow('Ollama: model requires more system memory')

    const offline: Fetch = async () => {
      throw new TypeError('fetch failed')
    }
    await expect(
      createOllamaProvider({ ...options, fetch: offline }).complete({ system: '', prompt: '' }),
    ).rejects.toThrow(
      'cannot reach the local model at http://localhost:11434/api/chat: fetch failed. Is it running?',
    )
  })

  it('rejects an empty answer', async () => {
    const llm = createOllamaProvider({ ...options, fetch: fakeFetch(200, ['{"done":true}']).fetch })
    await expect(llm.complete({ system: '', prompt: '' })).rejects.toThrow('no message content')
  })
})

describe('createOpenAICompatibleProvider', () => {
  const sse = (...contents: string[]) => [
    ...contents.map(
      (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
    ),
    ': keep-alive\n',
    'data: [DONE]\n\n',
  ]

  it('streams chat completions with response_format and an optional key', async () => {
    const { fetch, calls } = fakeFetch(200, sse('h', 'i'))
    const llm = createOpenAICompatibleProvider({
      ...options,
      baseUrl: 'http://localhost:1234',
      apiKey: 'k',
      fetch,
    })

    expect(await llm.complete({ system: 's', prompt: 'p', schema: { type: 'object' } })).toBe('hi')
    expect(calls[0]?.url).toBe('http://localhost:1234/v1/chat/completions')
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer k')
    const body = JSON.parse(String(calls[0]?.init.body))
    expect(body.stream).toBe(true)
    expect(body.response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'answer', strict: true, schema: { type: 'object' } },
    })
  })

  it('surfaces errors and rejects an empty answer', async () => {
    const error = fakeFetch(200, ['data: {"error":{"message":"context too long"}}\n']).fetch
    await expect(
      createOpenAICompatibleProvider({ ...options, fetch: error }).complete({
        system: '',
        prompt: '',
      }),
    ).rejects.toThrow('model error: context too long')
    const empty = createOpenAICompatibleProvider({ ...options, fetch: fakeFetch(200, sse()).fetch })
    await expect(empty.complete({ system: '', prompt: '' })).rejects.toThrow('no message content')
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
