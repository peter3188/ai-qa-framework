import { z } from 'zod'
import { blackboxConfigSchema } from './blackbox.ts'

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

/**
 * A known-flaky test taken out of G2 until it is fixed (docs/qa-strategy.md §5.3).
 * Quarantine is visible debt: it needs an issue and an end date, and G9 lists it on every run.
 * Incident regression tests (`@INC-…`) can never be quarantined (G3).
 */
export const quarantineEntrySchema = z.object({
  /** Test name exactly as the reports show it (see `qa flaky`). */
  name: z.string().min(1),
  /** Repository-relative test file or glob; without it the name matches in any file. */
  file: z.string().min(1).optional(),
  /** Issue that tracks the fix. */
  issue: z.string().regex(/^https:\/\/\S+$/, 'must be an https URL'),
  /** Last day (YYYY-MM-DD, UTC) the quarantine applies. */
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD'),
})

export const flakyConfigSchema = z.object({
  quarantine: z.array(quarantineEntrySchema).default([]),
})

/**
 * Risk-based auto-merge (docs/qa-strategy.md §5.4). A pull request is high risk when it touches
 * one of these paths, changes dependencies, deletes tests, is very large or is marked breaking;
 * high-risk pull requests wait for a person, everything else merges once CI passes.
 */
export const autoMergeConfigSchema = z.object({
  highRiskPaths: z
    .array(z.string())
    .default([
      '.github/**',
      'qa.config.*',
      'CLAUDE.md',
      'docs/qa-strategy.md',
      'packages/gate/src/**',
      'packages/core/src/config.ts',
      'packages/cli/scripts/**',
      'packages/cli/vite.bundle.config.ts',
    ]),
  /** Added + deleted lines above which a person reviews. */
  maxChangedLines: z.number().int().positive().default(1500),
})

/**
 * A non-npm project (Android, iOS, Unity, …) declared in qa.config (docs/multiplatform.md §4.2).
 * Paths in `reports` and `tests` are globs relative to `dir`.
 */
const testReportSchema = z.object({
  format: z.enum(['junit', 'nunit']),
  path: z.string().min(1),
  /** Tool label shown next to tests, e.g. `gradle` → `android/gradle`. Default: the format. */
  tool: z.string().min(1).optional(),
})

export const platformSchema = z.enum([
  'android',
  'ios',
  'unity',
  'electron',
  'react-native',
  'web',
  'node',
  'other',
])

/** Gradle project path such as `:core` or `:feature:login`. */
export const modulePathSchema = z
  .string()
  .regex(/^(?::[A-Za-z0-9_.-]+)+$/, 'must be a Gradle project path such as :core')

const kindCommandsSchema = z.object({
  unit: z.string().min(1).optional(),
  e2e: z.string().min(1).optional(),
  mutation: z.string().min(1).optional(),
})

/** SwiftPM target name such as `CartCore` (Package.swift `.target(name:)`). */
export const swiftTargetSchema = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'must be a SwiftPM target name such as CartCore')

/** `tasks` and `triggers` of one graph kind, keyed by that kind's module names. */
function modulesOf<G extends string>(graph: G, name: z.ZodString) {
  return z.object({
    graph: z.literal(graph),
    /**
     * What `{modules}` in a command expands to, per module and kind, e.g.
     * `{ ':core': { unit: ':core:test', mutation: ':core:pitest' } }`. Affected modules without an
     * entry for the kind add nothing; when none add anything the step is skipped.
     */
    tasks: z.record(name, kindCommandsSchema).default({}),
    /**
     * Commands without `{modules}` (e.g. an E2E tool) run only when one of these modules is
     * affected. Without an entry they run whenever anything in the project changed.
     */
    triggers: z
      .object({
        unit: z.array(name).optional(),
        e2e: z.array(name).optional(),
        mutation: z.array(name).optional(),
      })
      .default({}),
  })
}

/**
 * Module-level selection inside a declared project (docs/multiplatform.md §4.3). The module graph
 * is read statically; a changed module selects itself and every module that depends on it.
 * - `gradle`: `include(...)` in settings.gradle(.kts) and `project(":x")` dependencies.
 * - `swiftpm`: `.target` / `.testTarget` / `.executableTarget` in Package.swift.
 */
export const projectModulesSchema = z.discriminatedUnion('graph', [
  modulesOf('gradle', modulePathSchema),
  modulesOf('swiftpm', swiftTargetSchema),
])

export const projectConfigSchema = z
  .object({
    /** `<folder>/<name>` like npm workspaces, e.g. `apps/sample-android`. */
    dir: z
      .string()
      .regex(/^[^/\s]+\/[^/\s]+$/, 'must be <folder>/<name>, e.g. apps/sample-android'),
    platform: platformSchema,
    /**
     * Shell commands run in `dir` by `qa run`. `{modules}` expands to the `modules.tasks` of the
     * affected modules; `{tests}` is reserved for selected tests and currently removed.
     */
    commands: kindCommandsSchema.default({}),
    modules: projectModulesSchema.optional(),
    /** Test files, so the Quality Gate does not count them as source (G4, G5). */
    tests: z.array(z.string()).default([]),
    reports: z
      .object({
        unit: z.array(testReportSchema).default([]),
        e2e: z.array(testReportSchema).default([]),
        coverage: z
          .array(
            z.object({
              format: z.enum(['lcov', 'jacoco', 'cobertura']),
              path: z.string().min(1),
              /** Source folder the report's paths are relative to (relative to `dir`). */
              sourceRoot: z.string().default('.'),
              /**
               * lcov only: checkout path of the machine that wrote the report (GameCI: `/github/workspace/`).
               * It is removed and the rest is read as repository-relative.
               */
              stripPrefix: z.string().optional(),
            }),
          )
          .default([]),
        mutation: z
          .array(
            z.object({
              /** pit: PIT mutations.xml (JVM). stryker: StrykerJS JSON (non-workspace JS projects). */
              format: z.enum(['pit', 'stryker']),
              path: z.string().min(1),
              /** Folder the report's file paths are relative to (relative to `dir`). */
              sourceRoot: z.string().default('.'),
            }),
          )
          .default([]),
      })
      .default(() => ({ unit: [], e2e: [], coverage: [], mutation: [] })),
  })
  .refine(
    (project) =>
      project.modules !== undefined ||
      !Object.values(project.commands).some((command) => command?.includes('{modules}')),
    { message: 'a command uses {modules}, so the project needs `modules`', path: ['modules'] },
  )

export const qaConfigSchema = z.object({
  requirementsDir: z.string().min(1).default('requirements'),
  incidentsDir: z.string().min(1).default('incidents'),
  baseBranch: z.string().min(1).default('main'),
  gate: gateThresholdsSchema.default(() => gateThresholdsSchema.parse({})),
  impact: impactConfigSchema.default(() => impactConfigSchema.parse({})),
  trace: traceConfigSchema.default(() => traceConfigSchema.parse({})),
  testgen: testgenConfigSchema.default(() => testgenConfigSchema.parse({})),
  flaky: flakyConfigSchema.default(() => flakyConfigSchema.parse({})),
  autoMerge: autoMergeConfigSchema.default(() => autoMergeConfigSchema.parse({})),
  /** Autonomous Black-box QA (docs/blackbox-qa.md): environments, safety and budgets. */
  blackbox: blackboxConfigSchema.default(() => blackboxConfigSchema.parse({})),
  projects: z
    .array(projectConfigSchema)
    .default([])
    .refine(
      (list) => new Set(list.map((p) => p.dir)).size === list.length,
      'project dirs must be unique',
    ),
})

export type ProjectConfig = z.output<typeof projectConfigSchema>

export type AutoMergeConfig = z.output<typeof autoMergeConfigSchema>

export type QuarantineEntry = z.output<typeof quarantineEntrySchema>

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
