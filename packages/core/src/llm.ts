import { z } from 'zod'

export interface LlmRequest {
  system: string
  prompt: string
  /** JSON schema the answer must follow (structured output). */
  schema?: Record<string, unknown>
}

/** Tokens of one call. `estimated`: the runtime did not report them (≈ 4 characters a token). */
export interface LlmUsage {
  input: number
  output: number
  estimated: boolean
}

export interface LlmCompletion {
  text: string
  usage: LlmUsage
}

/** A language model behind a local runtime (Ollama, LM Studio, llama.cpp server …). */
export interface LlmProvider {
  /** Human-readable `provider:model`, recorded in reports. */
  readonly name: string
  /** Returns the raw text of the answer (a JSON string when `schema` is given). */
  complete(request: LlmRequest): Promise<string>
  /** Same as `complete`, with the token counts the runtime reported (budgets, §4.5). */
  completeWithUsage?(request: LlmRequest): Promise<LlmCompletion>
}

/**
 * Runs a command with text on stdin and returns stdout and stderr separately. CLI-based model
 * adapters (Claude Code `claude -p`, Codex `codex exec`) read their answer from stdout.
 */
export interface CommandExec {
  exec(
    command: string,
    args: readonly string[],
    options: { cwd: string; input?: string; timeoutMs?: number },
  ): Promise<{ code: number; stdout: string; stderr: string }>
}

/** Rough token count of a text: ~4 characters a token. Used when the runtime reports none. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4)

/** A completion with usage: the runtime's counts when it reports them, an estimate otherwise. */
export async function completeCounting(
  provider: LlmProvider,
  request: LlmRequest,
): Promise<LlmCompletion> {
  if (provider.completeWithUsage) return provider.completeWithUsage(request)
  const text = await provider.complete(request)
  return {
    text,
    usage: {
      input: estimateTokens(request.system) + estimateTokens(request.prompt),
      output: estimateTokens(text),
      estimated: true,
    },
  }
}

export const testTechniqueSchema = z.enum([
  'equivalence-partitioning',
  'boundary-value',
  'decision-table',
  'state-transition',
  'error-guessing',
  /** Black-box design tables (docs/blackbox-qa.md §4.3): free exploration within a charter. */
  'exploratory',
])

/** One row of a test design table (CLAUDE.md: design before code). */
export const testCaseDesignSchema = z.object({
  criterion: z.string().regex(/^AC\d+$/),
  technique: testTechniqueSchema,
  description: z.string().min(1),
  input: z.string(),
  expected: z.string().min(1),
})

export const testDesignSchema = z.object({ cases: z.array(testCaseDesignSchema).min(1) })

export const testgenReportSchema = z.object({
  generatedAt: z.string(),
  requirement: z.string(),
  provider: z.string(),
  accepted: z.boolean(),
  /** Repository-relative paths. */
  testFile: z.string(),
  designFile: z.string(),
  design: testDesignSchema.nullable(),
  /** Acceptance criteria without any designed case. */
  uncoveredCriteria: z.array(z.string()),
  attempts: z.array(
    z.object({
      attempt: z.number().int().positive(),
      /** Last stage reached: design, code, typecheck, test, mutation, done. */
      stage: z.enum(['design', 'code', 'typecheck', 'test', 'mutation', 'salvage', 'done']),
      passed: z.boolean(),
      output: z.string().optional(),
      /** The test file the model produced in this attempt (for review and debugging). */
      code: z.string().optional(),
    }),
  ),
  mutation: z
    .object({ killed: z.number().int(), total: z.number().int(), score: z.number().nullable() })
    .nullable(),
  /**
   * Tests removed by the salvage step because they failed while others passed. Each one is either
   * a wrong test or a real bug — a person must look at them.
   */
  droppedTests: z.array(z.object({ title: z.string(), failure: z.string() })).default([]),
  durationMs: z.number().nonnegative(),
})

export type TestTechnique = z.output<typeof testTechniqueSchema>
export type TestCaseDesign = z.output<typeof testCaseDesignSchema>
export type TestDesign = z.output<typeof testDesignSchema>
export type TestgenReport = z.output<typeof testgenReportSchema>
