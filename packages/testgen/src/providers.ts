import type { LlmProvider, LlmRequest } from '@aqf/core'

/** `fetch` is injected so tests (and proxies) can replace it. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>

export interface ProviderOptions {
  baseUrl: string
  model: string
  temperature: number
  timeoutMs: number
  /** Ollama only: context window (`options.num_ctx`). */
  contextLength?: number
  /** OpenAI-compatible runtimes that require a key. */
  apiKey?: string
  fetch?: Fetch
}

async function post(options: ProviderOptions, path: string, body: unknown): Promise<unknown> {
  const url = `${options.baseUrl.replace(/\/+$/, '')}${path}`
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (options.apiKey) headers.authorization = `Bearer ${options.apiKey}`
  let response: Response
  try {
    response = await (options.fetch ?? fetch)(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs),
    })
  } catch (cause) {
    const reason =
      (cause as Error).name === 'TimeoutError'
        ? `timed out after ${options.timeoutMs} ms`
        : (cause as Error).message
    throw new Error(`cannot reach the local model at ${url}: ${reason}. Is it running?`, { cause })
  }
  if (!response.ok) {
    const text = (await response.text()).slice(0, 500)
    throw new Error(`${url} answered ${response.status}: ${text}`)
  }
  return response.json()
}

const messages = (request: LlmRequest) => [
  { role: 'system', content: request.system },
  { role: 'user', content: request.prompt },
]

/** Ollama's native chat API: structured output via `format`, context size via `num_ctx`. */
export function createOllamaProvider(options: ProviderOptions): LlmProvider {
  return {
    name: `ollama:${options.model}`,
    async complete(request) {
      const body = (await post(options, '/api/chat', {
        model: options.model,
        messages: messages(request),
        stream: false,
        ...(request.schema ? { format: request.schema } : {}),
        options: {
          temperature: options.temperature,
          ...(options.contextLength ? { num_ctx: options.contextLength } : {}),
        },
      })) as { message?: { content?: string } }
      const content = body.message?.content
      if (typeof content !== 'string') throw new Error('Ollama returned no message content')
      return content
    },
  }
}

/** OpenAI-compatible chat completions (LM Studio, llama.cpp server, vLLM, Ollama `/v1`). */
export function createOpenAICompatibleProvider(options: ProviderOptions): LlmProvider {
  return {
    name: `openai-compatible:${options.model}`,
    async complete(request) {
      const body = (await post(options, '/v1/chat/completions', {
        model: options.model,
        messages: messages(request),
        temperature: options.temperature,
        ...(request.schema
          ? {
              response_format: {
                type: 'json_schema',
                json_schema: { name: 'answer', strict: true, schema: request.schema },
              },
            }
          : {}),
      })) as { choices?: { message?: { content?: string } }[] }
      const content = body.choices?.[0]?.message?.content
      if (typeof content !== 'string') throw new Error('the model returned no message content')
      return content
    },
  }
}
