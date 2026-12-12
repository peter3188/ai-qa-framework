import { z } from 'zod'

/**
 * Quality Gate thresholds. Defaults mirror docs/qa-strategy.md §5.1.
 * Changing a default requires updating that document in the same PR.
 */
export const gateThresholdsSchema = z.object({
  diffCoverage: z.number().min(0).max(100).default(80),
  maxCoverageDropPercentPoints: z.number().min(0).max(100).default(1),
  mutationScoreBreak: z.number().min(0).max(100).default(60),
  mutationScoreTarget: z.number().min(0).max(100).default(75),
})

/** Change impact analysis rules (docs/architecture.md §3.3 impact). Globs are repository-relative. */
export const impactConfigSchema = z.object({
  /** Unit/component test files, relative to each workspace. */
  unitTests: z.array(z.string()).default(['test/**/*.test.ts']),
  /** E2E spec files, relative to each workspace. */
  e2eTests: z.array(z.string()).default(['e2e/**/*.spec.ts']),
  /** A change to any of these files makes every test run (fail-safe). */
  fullRun: z
    .array(z.string())
    .default([
      'package.json',
      'package-lock.json',
      '.nvmrc',
      'tsconfig*.json',
      'qa.config.*',
      '.github/workflows/**',
      '*/*/package.json',
      '*/*/tsconfig*.json',
      '*/*/nuxt.config.*',
      '*/*/app.config.*',
      '*/*/vitest.config.*',
      '*/*/playwright.config.*',
      '*/*/app/app.vue',
      '*/*/app/app.config.*',
      '*/*/app/error.vue',
      '*/*/app/router.options.*',
      '*/*/app/layouts/**',
      '*/*/app/middleware/**',
      '*/*/app/plugins/**',
    ]),
  /** Changes to these files never select tests (documentation, editor and lint settings). */
  ignore: z
    .array(z.string())
    .default([
      '**/*.md',
      'docs/**',
      'requirements/**',
      'LICENSE',
      '.gitignore',
      '.prettierrc*',
      '.prettierignore',
      'eslint.config.*',
      'renovate.json',
      '.github/ISSUE_TEMPLATE/**',
    ]),
})

/** Which tests count for requirement / incident traceability. */
export const traceConfigSchema = z.object({
  /**
   * Repository-relative globs of test files whose REQ/INC references count.
   * Framework packages use ids as test data in titles, so only apps count by default.
   */
  testFiles: z.array(z.string()).default(['apps/**']),
})

/** AI test generation with a local model (docs/architecture.md §3.3 testgen, ADR-016). */
export const testgenConfigSchema = z.object({
  /** `ollama`: Ollama's native API. `openai-compatible`: LM Studio, llama.cpp server, vLLM … */
  provider: z.enum(['ollama', 'openai-compatible']).default('ollama'),
  baseUrl: z.string().url().default('http://localhost:11434'),
  model: z.string().min(1).default('qwen2.5-coder:7b'),
  /** Context window requested from Ollama. Source files are in the prompt, so keep it large. */
  contextLength: z.number().int().positive().default(16384),
  temperature: z.number().min(0).max(2).default(0.2),
  /** Fix-and-retry rounds after the first attempt fails a check. */
  maxAttempts: z.number().int().min(1).max(10).default(3),
  /** Per LLM call. CPU-only machines can be slow. */
  timeoutMs: z.number().int().positive().default(900_000),
  /** Environment variable holding an API key, for runtimes that need one. */
  apiKeyEnv: z.string().default('QA_LLM_API_KEY'),
})

export const qaConfigSchema = z.object({
  requirementsDir: z.string().min(1).default('requirements'),
  incidentsDir: z.string().min(1).default('incidents'),
  baseBranch: z.string().min(1).default('main'),
  gate: gateThresholdsSchema.default(() => gateThresholdsSchema.parse({})),
  impact: impactConfigSchema.default(() => impactConfigSchema.parse({})),
  trace: traceConfigSchema.default(() => traceConfigSchema.parse({})),
  testgen: testgenConfigSchema.default(() => testgenConfigSchema.parse({})),
})

export type TestgenConfig = z.output<typeof testgenConfigSchema>

export type TraceConfig = z.output<typeof traceConfigSchema>

export type ImpactConfig = z.output<typeof impactConfigSchema>

export type QaConfigInput = z.input<typeof qaConfigSchema>
export type QaConfig = z.output<typeof qaConfigSchema>

/** Typed helper for `qa.config.ts`. Validates and fills defaults. */
export function defineQaConfig(input: QaConfigInput = {}): QaConfig {
  const config = qaConfigSchema.parse(input)
  if (config.gate.mutationScoreBreak > config.gate.mutationScoreTarget) {
    throw new Error('gate.mutationScoreBreak must not exceed gate.mutationScoreTarget')
  }
  return config
}
