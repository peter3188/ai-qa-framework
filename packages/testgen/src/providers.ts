import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { Readable } from 'node:stream'
import { estimateTokens, type LlmCompletion, type LlmProvider, type LlmRequest } from '@aqf/core'

/** `fetch` is injected so tests (and proxies) can replace it. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>

/**
 * fetch-like POST over `node:http(s)`. Node's built-in fetch aborts when response headers take
 * longer than 5 minutes; a local model on a CPU can spend that long just reading a long prompt
 * before it sends anything. `node:http` has no such limit; the request timeout still applies.
 */
export const nodeFetch: Fetch = (url, init) =>
  new Promise((resolve, reject) => {
    const target = new URL(url)
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest
    const request = send(
      target,
      {
        method: init.method ?? 'GET',
        headers: (init.headers ?? {}) as Record<string, string>,
        ...(init.signal ? { signal: init.signal } : {}),
      },
      (response) => {
        const body = Readable.toWeb(response) as unknown as ReadableStream<Uint8Array>
        resolve(new Response(body, { status: response.statusCode ?? 502 }))
      },
    )
    request.on('error', reject)
    if (typeof init.body === 'string') request.write(init.body)
    request.end()
  })

export interface ProviderOptions {
  baseUrl: string
  model: string
  temperature: number
  timeoutMs: number
  /** Ollama only: context window (`options.num_ctx`). */
  contextLength?: number
  /**
   * Ollama only: `think` for reasoning models (Qwen3, Gemma 4 …). `false` skips the hidden reasoning
   * a short structured answer does not need — much faster on a CPU. Unset = the model's default.
   */
  think?: boolean
  /** OpenAI-compatible runtimes that require a key. */
  apiKey?: string
  fetch?: Fetch
}

/**
 * Posts a streaming request and returns the response. Streaming matters: Node's fetch gives up
 * when response headers take longer than 5 minutes, and a non-streaming local model on a CPU
 * only sends them after the whole answer is generated.
 */
async function open(options: ProviderOptions, path: string, body: unknown): Promise<Response> {
  const url = `${options.baseUrl.replace(/\/+$/, '')}${path}`
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (options.apiKey) headers.authorization = `Bearer ${options.apiKey}`
  let response: Response
  try {
    response = await (options.fetch ?? nodeFetch)(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs),
    })
  } catch (cause) {
    throw new Error(
      `cannot reach the local model at ${url}: ${reason(cause, options)}. Is it running?`,
      { cause },
    )
  }
  if (!response.ok) {
    const text = (await response.text()).slice(0, 500)
    throw new Error(`${url} answered ${response.status}: ${text}`)
  }
  return response
}

const reason = (cause: unknown, options: ProviderOptions) =>
  ['TimeoutError', 'AbortError'].includes((cause as Error).name)
    ? `timed out after ${options.timeoutMs} ms`
    : (cause as Error).message

/** Yields the non-empty lines of a streamed body. */
async function* lines(response: Response, options: ProviderOptions): AsyncGenerator<string> {
  if (!response.body) throw new Error('the model sent an empty response')
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        if (line) yield line
        newline = buffer.indexOf('\n')
      }
    }
  } catch (cause) {
    throw new Error(`the answer stream broke off: ${reason(cause, options)}`, { cause })
  }
  const rest = (buffer + decoder.decode()).trim()
  if (rest) yield rest
}

const messages = (request: LlmRequest) => [
  { role: 'system', content: request.system },
  { role: 'user', content: request.prompt },
]

/** Ollama's native chat API: structured output via `format`, context size via `num_ctx`. */
export function createOllamaProvider(options: ProviderOptions): LlmProvider {
  async function completeWithUsage(request: LlmRequest): Promise<LlmCompletion> {
    const response = await open(options, '/api/chat', {
      model: options.model,
      messages: messages(request),
      stream: true,
      ...(request.schema ? { format: request.schema } : {}),
      ...(options.think !== undefined ? { think: options.think } : {}),
      options: {
        temperature: options.temperature,
        ...(options.contextLength ? { num_ctx: options.contextLength } : {}),
      },
    })
    // NDJSON: {"message":{"content":"…"},"done":false} … {"done":true,"prompt_eval_count":…,"eval_count":…}
    let text = ''
    let input: number | undefined
    let output: number | undefined
    for await (const line of lines(response, options)) {
      const part = JSON.parse(line) as {
        message?: { content?: string }
        error?: string
        prompt_eval_count?: number
        eval_count?: number
      }
      if (part.error) throw new Error(`Ollama: ${part.error}`)
      text += part.message?.content ?? ''
      if (typeof part.prompt_eval_count === 'number') input = part.prompt_eval_count
      if (typeof part.eval_count === 'number') output = part.eval_count
    }
    if (text === '') throw new Error('Ollama returned no message content')
    const estimated = input === undefined || output === undefined
    return {
      text,
      usage: {
        input: input ?? estimateTokens(request.system) + estimateTokens(request.prompt),
        output: output ?? estimateTokens(text),
        estimated,
      },
    }
  }
  return {
    name: `ollama:${options.model}`,
    completeWithUsage,
    complete: async (request) => (await completeWithUsage(request)).text,
  }
}

/** OpenAI-compatible chat completions (LM Studio, llama.cpp server, vLLM, Ollama `/v1`). */
export function createOpenAICompatibleProvider(options: ProviderOptions): LlmProvider {
  return {
    name: `openai-compatible:${options.model}`,
    async complete(request) {
      const response = await open(options, '/v1/chat/completions', {
        model: options.model,
        messages: messages(request),
        temperature: options.temperature,
        stream: true,
        ...(request.schema
          ? {
              response_format: {
                type: 'json_schema',
                json_schema: { name: 'answer', strict: true, schema: request.schema },
              },
            }
          : {}),
      })
      // Server-sent events: `data: {"choices":[{"delta":{"content":"…"}}]}` … `data: [DONE]`
      let text = ''
      for await (const line of lines(response, options)) {
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') break
        const part = JSON.parse(data) as {
          choices?: { delta?: { content?: string } }[]
          error?: { message?: string }
        }
        if (part.error) throw new Error(`model error: ${part.error.message ?? 'unknown'}`)
        text += part.choices?.[0]?.delta?.content ?? ''
      }
      if (text === '') throw new Error('the model returned no message content')
      return text
    },
  }
}
