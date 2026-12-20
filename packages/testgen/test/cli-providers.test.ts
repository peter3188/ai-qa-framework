import { readFile } from 'node:fs/promises'
import type { CommandExec } from '@aqf/core'
import { describe, expect, it } from 'vitest'
import { createClaudeCliProvider, createCodexCliProvider } from '../src/index.ts'

interface Call {
  command: string
  args: readonly string[]
  cwd: string
  input?: string
  schemaFile?: string
}

/** A CommandExec that records calls and answers with a fixed result. */
function fakeExec(result: { code?: number; stdout: string; stderr?: string }) {
  const calls: Call[] = []
  const exec: CommandExec = {
    async exec(command, args, options) {
      const call: Call = { command, args, cwd: options.cwd }
      if (options.input !== undefined) call.input = options.input
      const at = args.indexOf('--output-schema')
      if (at >= 0) call.schemaFile = await readFile(args[at + 1] as string, 'utf8')
      calls.push(call)
      return { code: result.code ?? 0, stdout: result.stdout, stderr: result.stderr ?? '' }
    },
  }
  return { exec, calls }
}

const SCHEMA = { type: 'object', properties: { candidateId: { type: 'string' } } }
const REQUEST = { system: 'pick one', prompt: 'candidates: c1, c2', schema: SCHEMA }

describe('createClaudeCliProvider', () => {
  it('runs claude -p without tools, the prompt on stdin, and reads the structured output', async () => {
    const { exec, calls } = fakeExec({
      stdout: JSON.stringify({
        is_error: false,
        result: 'ok',
        structured_output: { candidateId: 'c2' },
        usage: { input_tokens: 120, output_tokens: 9 },
      }),
    })
    const provider = createClaudeCliProvider({ exec, model: 'opus', timeoutMs: 5000 })
    expect(provider.name).toBe('claude-cli:opus')
    expect(await provider.completeWithUsage?.(REQUEST)).toEqual({
      text: '{"candidateId":"c2"}',
      usage: { input: 120, output: 9, estimated: false },
    })
    const call = calls[0]
    expect(call?.command).toBe('claude')
    expect(call?.input).toBe('candidates: c1, c2')
    expect(call?.args).toEqual([
      '-p',
      '--output-format',
      'json',
      '--system-prompt',
      'pick one',
      '--tools',
      '',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--max-turns',
      '2',
      '--json-schema',
      JSON.stringify(SCHEMA),
      '--model',
      'opus',
    ])
    // An empty temporary folder, never the repository.
    expect(call?.cwd).toMatch(/aqf-llm-/)
  })

  it('uses the text result without a schema, and estimates usage when none is reported', async () => {
    const { exec, calls } = fakeExec({ stdout: JSON.stringify({ result: 'hello' }) })
    const provider = createClaudeCliProvider({ exec, timeoutMs: 5000 })
    expect(provider.name).toBe('claude-cli:default')
    const answer = await provider.completeWithUsage?.({ system: 's', prompt: 'p' })
    expect(answer?.text).toBe('hello')
    expect(answer?.usage.estimated).toBe(true)
    expect(calls[0]?.args).not.toContain('--model')
    expect(calls[0]?.args).not.toContain('--json-schema')
  })

  it('treats an error result (sign-in, rate limit) as a failure even with exit code 0', async () => {
    const { exec } = fakeExec({ stdout: JSON.stringify({ is_error: true, result: 'rate limit' }) })
    const provider = createClaudeCliProvider({ exec, timeoutMs: 5000 })
    await expect(provider.complete(REQUEST)).rejects.toThrow('claude: rate limit')
  })

  it('reports stderr when the output is not JSON', async () => {
    const { exec } = fakeExec({ code: 1, stdout: '', stderr: 'command not found' })
    const provider = createClaudeCliProvider({ exec, timeoutMs: 5000 })
    await expect(provider.complete(REQUEST)).rejects.toThrow(
      'claude exited with 1: command not found',
    )
  })
})

describe('createCodexCliProvider', () => {
  const events = (...lines: object[]) => lines.map((l) => JSON.stringify(l)).join('\n')

  it('runs codex exec read-only with the schema file and reads the last message and usage', async () => {
    const { exec, calls } = fakeExec({
      stdout: events(
        { type: 'thread.started' },
        { type: 'item.completed', item: { type: 'reasoning', text: 'thinking' } },
        { type: 'item.completed', item: { type: 'agent_message', text: '{"candidateId":"c1"}' } },
        { type: 'turn.completed', usage: { input_tokens: 300, output_tokens: 12 } },
      ),
    })
    const provider = createCodexCliProvider({ exec, model: 'gpt-5.5', timeoutMs: 5000 })
    expect(provider.name).toBe('codex-cli:gpt-5.5')
    expect(await provider.completeWithUsage?.(REQUEST)).toEqual({
      text: '{"candidateId":"c1"}',
      usage: { input: 300, output: 12, estimated: false },
    })
    const call = calls[0]
    expect(call?.command).toBe('codex')
    expect(call?.args.slice(0, 6)).toEqual([
      'exec',
      '--json',
      '--skip-git-repo-check',
      '--ephemeral',
      '--sandbox',
      'read-only',
    ])
    expect(call?.args).toContain('--output-schema')
    expect(call?.args.slice(-3)).toEqual(['--model', 'gpt-5.5', '-'])
    expect(JSON.parse(call?.schemaFile ?? '{}')).toEqual(SCHEMA)
    // No system-prompt flag: the system text leads the prompt on stdin.
    expect(call?.input).toBe('pick one\n\n---\n\ncandidates: c1, c2')
  })

  it('fails on a failed turn', async () => {
    const { exec } = fakeExec({
      stdout: events({ type: 'turn.failed', error: { message: 'usage limit reached' } }),
    })
    const provider = createCodexCliProvider({ exec, timeoutMs: 5000 })
    await expect(provider.complete(REQUEST)).rejects.toThrow('codex: usage limit reached')
  })

  it('fails when no message came back', async () => {
    const { exec } = fakeExec({ stdout: events({ type: 'turn.completed', usage: {} }) })
    const provider = createCodexCliProvider({ exec, timeoutMs: 5000 })
    await expect(provider.complete({ system: 's', prompt: 'p' })).rejects.toThrow('no answer')
  })
})
