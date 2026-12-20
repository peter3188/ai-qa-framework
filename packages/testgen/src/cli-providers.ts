import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  estimateTokens,
  type CommandExec,
  type LlmCompletion,
  type LlmProvider,
  type LlmRequest,
} from '@aqf/core'

/*
 * LlmProvider adapters for a personal subscription used through its CLI (docs/blackbox-qa.md
 * §14.1): Claude Code (`claude -p`) and Codex (`codex exec`). They are for your own machine:
 * the prompt — page content included — goes to the service, and automated or CI use depends on
 * each service's terms. Nothing here runs in this repository's CI.
 *
 * Both run in an empty temporary folder with every tool off, so a model call can neither read
 * the repository nor run anything: it only answers the prompt.
 */

export interface CliProviderOptions {
  exec: CommandExec
  /** `--model` of the CLI; unset = the CLI's default model. */
  model?: string
  timeoutMs: number
  /** Executable name or path. Default `claude` / `codex`. */
  command?: string
}

const estimate = (request: LlmRequest, text: string) => ({
  input: estimateTokens(request.system) + estimateTokens(request.prompt),
  output: estimateTokens(text),
  estimated: true,
})

async function inTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'aqf-llm-'))
  try {
    return await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const failure = (name: string, code: number, stderr: string, stdout: string) =>
  new Error(`${name} exited with ${code}: ${(stderr || stdout).trim().slice(-500)}`)

/** Claude Code `-p --output-format json` result (fields this adapter reads). */
interface ClaudeResult {
  is_error?: boolean
  result?: string
  structured_output?: unknown
  usage?: { input_tokens?: number; output_tokens?: number }
}

/** Claude Code in print mode: `claude -p --output-format json [--json-schema …]`, prompt on stdin. */
export function createClaudeCliProvider(options: CliProviderOptions): LlmProvider {
  const command = options.command ?? 'claude'
  const name = `claude-cli:${options.model ?? 'default'}`
  async function completeWithUsage(request: LlmRequest): Promise<LlmCompletion> {
    const args = [
      '-p',
      '--output-format',
      'json',
      '--system-prompt',
      request.system,
      // No tools, no MCP servers, nothing saved: a plain question and answer.
      '--tools',
      '',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--max-turns',
      '2',
      ...(request.schema ? ['--json-schema', JSON.stringify(request.schema)] : []),
      ...(options.model ? ['--model', options.model] : []),
    ]
    const { code, stdout, stderr } = await inTempDir((cwd) =>
      options.exec.exec(command, args, {
        cwd,
        input: request.prompt,
        timeoutMs: options.timeoutMs,
      }),
    )
    let parsed: ClaudeResult
    try {
      parsed = JSON.parse(stdout) as ClaudeResult
    } catch {
      throw failure(command, code, stderr, stdout)
    }
    // Sign-in failures and rate limits arrive as an error result on stdout (exit code may be 0).
    if (parsed.is_error || code !== 0) {
      throw new Error(`${command}: ${String(parsed.result ?? stderr).slice(0, 500)}`)
    }
    const text =
      request.schema && parsed.structured_output !== undefined
        ? JSON.stringify(parsed.structured_output)
        : (parsed.result ?? '')
    if (text === '') throw new Error(`${command} returned no answer`)
    const input = parsed.usage?.input_tokens
    const output = parsed.usage?.output_tokens
    return {
      text,
      usage:
        typeof input === 'number' && typeof output === 'number'
          ? { input, output, estimated: false }
          : estimate(request, text),
    }
  }
  return {
    name,
    completeWithUsage,
    complete: async (request) => (await completeWithUsage(request)).text,
  }
}

/** One line of `codex exec --json` (JSONL events this adapter reads). */
interface CodexEvent {
  type?: string
  item?: { type?: string; text?: string }
  usage?: { input_tokens?: number; output_tokens?: number }
  message?: string
  error?: { message?: string }
}

/**
 * Codex non-interactive mode: `codex exec --json --sandbox read-only [--output-schema f] -`, the
 * prompt on stdin. Codex has no system-prompt flag, so the system text leads the prompt.
 */
export function createCodexCliProvider(options: CliProviderOptions): LlmProvider {
  const command = options.command ?? 'codex'
  const name = `codex-cli:${options.model ?? 'default'}`
  async function completeWithUsage(request: LlmRequest): Promise<LlmCompletion> {
    const { code, stdout, stderr } = await inTempDir(async (cwd) => {
      const schemaFile = join(cwd, 'schema.json')
      if (request.schema) await writeFile(schemaFile, JSON.stringify(request.schema))
      const args = [
        'exec',
        '--json',
        '--skip-git-repo-check',
        '--ephemeral',
        '--sandbox',
        'read-only',
        ...(request.schema ? ['--output-schema', schemaFile] : []),
        ...(options.model ? ['--model', options.model] : []),
        '-',
      ]
      const input = `${request.system}\n\n---\n\n${request.prompt}`
      return options.exec.exec(command, args, { cwd, input, timeoutMs: options.timeoutMs })
    })
    let text = ''
    let usage: { input: number; output: number } | undefined
    let error: string | undefined
    for (const line of stdout.split('\n')) {
      if (!line.trim().startsWith('{')) continue
      let event: CodexEvent
      try {
        event = JSON.parse(line) as CodexEvent
      } catch {
        continue
      }
      if (event.type === 'item.completed' && event.item?.type === 'agent_message') {
        text = event.item.text ?? text
      } else if (event.type === 'turn.completed' && event.usage) {
        const { input_tokens: input, output_tokens: output } = event.usage
        if (typeof input === 'number' && typeof output === 'number') usage = { input, output }
      } else if (event.type === 'turn.failed' || event.type === 'error') {
        error = event.error?.message ?? event.message ?? 'failed'
      }
    }
    if (error) throw new Error(`${command}: ${error.slice(0, 500)}`)
    if (code !== 0) throw failure(command, code, stderr, stdout)
    if (text === '') throw new Error(`${command} returned no answer`)
    return {
      text,
      usage: usage ? { ...usage, estimated: false } : estimate(request, text),
    }
  }
  return {
    name,
    completeWithUsage,
    complete: async (request) => (await completeWithUsage(request)).text,
  }
}
