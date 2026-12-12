import { posix } from 'node:path'
import { z } from 'zod'
import {
  testgenReportSchema,
  type LlmProvider,
  type ProcessRunner,
  type TestDesign,
  type TestgenReport,
} from '@aqf/core'
import {
  designJsonSchema,
  parseCodeAnswer,
  parseDesign,
  renderDesignMarkdown,
  type Criterion,
} from './design.ts'
import {
  codePrompt,
  designPrompt,
  fixPrompt,
  SYSTEM_PROMPT,
  type PromptContext,
} from './prompts.ts'
import { removeTests, vitestOutcome } from './salvage.ts'

/** File access relative to the repository root, injected for tests. */
export interface RepoIO {
  read(path: string): Promise<string>
  write(path: string, content: string): Promise<void>
  remove(path: string): Promise<void>
}

export interface GenerateInput {
  requirement: { id: string; title: string; criteria: Criterion[]; text: string }
  /** Repository-relative source files under test (all inside `workspaceDir`). */
  sources: { path: string; content: string }[]
  example?: { path: string; content: string }
  /** Repository-relative workspace, e.g. `apps/sample-app`. */
  workspaceDir: string
  isNuxt: boolean
  provider: LlmProvider
  runner: ProcessRunner
  io: RepoIO
  /** Absolute repository root, for running commands. */
  repoRoot: string
  maxAttempts: number
  skipMutation?: boolean
  /**
   * What the tests are for. Incidents get `@INC-…` titles and live in `test/regression/`.
   * `expect: 'fail'` (incident not fixed yet): accepted only when the tests fail on the current
   * code with assertion failures, i.e. they reproduce the incident.
   */
  subject?: { kind: 'requirement' | 'incident'; expect: 'pass' | 'fail' }
  /** Progress lines (attempt n, stage …). */
  log?: (line: string) => void
  clock?: () => number
}

type Stage = TestgenReport['attempts'][number]['stage']
interface Failure {
  stage: Stage
  output: string
}

/** `apps/web/test/generated/REQ-001.test.ts` → import `apps/web/app/utils/cart.ts` as `../../app/utils/cart`. */
export function importSpecifier(fromFile: string, target: string): string {
  let rel = posix.relative(posix.dirname(fromFile), target)
  if (!rel.startsWith('.')) rel = `./${rel}`
  return rel.replace(/\.(?:[cm]?ts)$/, '')
}

const stripExt = (path: string) => path.replace(/\.(?:[cm]?[jt]s)$/, '')

/**
 * Rewrites imports that clearly mean one of the sources (same path tail) to the exact specifier.
 * Small models often ignore the given path (`~/app/components/X.vue`, `../app/utils/cart.ts`);
 * this is deterministic and only touches specifiers that match exactly one source.
 */
export function fixImports(
  code: string,
  sources: readonly { path: string; specifier: string }[],
): {
  code: string
  fixed: string[]
} {
  const fixed: string[] = []
  const result = code.replace(
    /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bvi\.mock\(\s*)(['"])([^'"]+)\2/g,
    (match, prefix: string, quote: string, specifier: string) => {
      if (sources.some((s) => s.specifier === specifier)) return match
      // Only relative or aliased paths can mean a project file; packages and #virtual stay.
      if (!/^(?:\.{1,2}\/|~~?\/|@@?\/)/.test(specifier)) return match
      const tail = stripExt(specifier.replace(/^(?:(?:\.{1,2}|~~?|@@?)\/)+/, ''))
      const candidates = sources.filter((s) => {
        const target = stripExt(s.path)
        return tail.includes('/') ? target.endsWith(`/${tail}`) : target.split('/').pop() === tail
      })
      if (candidates.length !== 1) return match
      const replacement = (candidates[0] as { specifier: string }).specifier
      fixed.push(`${specifier} → ${replacement}`)
      return `${prefix}${quote}${replacement}${quote}`
    },
  )
  return { code: result, fixed }
}

const FORBIDDEN =
  /\b(?:it|test|describe)\.(?:only|skip|todo)\s*\(|toMatchSnapshot|toMatchInlineSnapshot/

/** Cheap checks before running anything. */
export function precheck(
  code: string,
  requirementId: string,
  kind: 'requirement' | 'incident' = 'requirement',
): string | undefined {
  if (kind === 'incident' && !code.includes(`@${requirementId}`)) {
    return `no test title references @${requirementId}; every title must start with it`
  }
  if (kind === 'requirement' && !code.includes(`[${requirementId}:AC`)) {
    return `no test title references [${requirementId}:ACn]; every title must start with it`
  }
  const forbidden = FORBIDDEN.exec(code)
  if (forbidden)
    return `forbidden construct "${forbidden[0]}" (.only/.skip/.todo and snapshots are not allowed)`
  return undefined
}

const strykerReportSchema = z.object({
  files: z.record(z.string(), z.object({ mutants: z.array(z.object({ status: z.string() })) })),
})

/** Killed/total mutants of a Stryker JSON report (errors and ignored mutants excluded). */
export function countKills(json: string): { killed: number; total: number; score: number | null } {
  const report = strykerReportSchema.parse(JSON.parse(json))
  const statuses = Object.values(report.files).flatMap((f) => f.mutants.map((m) => m.status))
  const killed = statuses.filter((s) => s === 'Killed' || s === 'Timeout').length
  const total = killed + statuses.filter((s) => s === 'Survived' || s === 'NoCoverage').length
  return { killed, total, score: total === 0 ? null : Math.round((killed / total) * 1000) / 10 }
}

const VITEST_CONFIG = 'vitest.testgen.config.ts'
const STRYKER_CONFIG = 'stryker.testgen.json'
const STRYKER_REPORT = 'reports/testgen/mutation.json'

/** A Vitest config that runs only the generated file, so Stryker credits kills to it alone. */
export function isolatedVitestConfig(testFileInWorkspace: string): string {
  return `// Temporary file written by \`qa testgen\`: runs only the generated test under Stryker.
import base from './vitest.config.ts'

export default async (env) => {
  const config = typeof base === 'function' ? await base(env) : await base
  return {
    ...config,
    test: {
      ...config.test,
      include: [${JSON.stringify(testFileInWorkspace)}],
      reporters: ['default'],
      coverage: { ...(config.test?.coverage ?? {}), enabled: false },
    },
  }
}
`
}

export function isolatedStrykerConfig(base: Record<string, unknown>, mutate: string[]): string {
  return `${JSON.stringify(
    {
      testRunner: 'vitest',
      plugins: ['@stryker-mutator/vitest-runner'],
      coverageAnalysis: 'perTest',
      ...base,
      $schema: undefined,
      mutate,
      vitest: { ...((base.vitest as object | undefined) ?? {}), configFile: VITEST_CONFIG },
      incremental: false,
      reporters: ['json', 'clear-text'],
      jsonReporter: { fileName: STRYKER_REPORT },
      htmlReporter: undefined,
      thresholds: { high: 75, low: 60, break: null },
    },
    null,
    2,
  )}\n`
}

/**
 * Design → code → verify (typecheck, run, mutation) → fix, up to `maxAttempts` code rounds.
 * The generated test is kept only when every check passes; the design table is always kept.
 */
export async function generateTests(input: GenerateInput): Promise<TestgenReport> {
  const clock = input.clock ?? Date.now
  const started = clock()
  const log = input.log ?? (() => {})
  const req = input.requirement
  const subject = input.subject ?? { kind: 'requirement', expect: 'pass' }
  const folder = subject.kind === 'incident' ? 'regression' : 'generated'
  const testFile = `${input.workspaceDir}/test/${folder}/${req.id}.test.ts`
  const designFile = `test-design/${req.id}.md`
  const inWorkspace = (path: string) => path.slice(input.workspaceDir.length + 1)
  const cwd = posix.join(input.repoRoot, input.workspaceDir)

  const ctx: PromptContext = {
    requirementId: req.id,
    title: req.title,
    criteria: req.criteria,
    requirementText: req.text,
    sources: input.sources.map((s) => ({ ...s, specifier: importSpecifier(testFile, s.path) })),
    ...(input.example ? { example: input.example } : {}),
    testFile,
    isNuxt: input.isNuxt,
    kind: subject.kind,
    expect: subject.expect,
  }

  const attempts: TestgenReport['attempts'] = []
  const finish = (
    accepted: boolean,
    design: TestDesign | null,
    uncovered: string[],
    mutation: TestgenReport['mutation'],
    dropped: { title: string; failure: string }[] = [],
  ) =>
    testgenReportSchema.parse({
      generatedAt: new Date(started).toISOString(),
      requirement: req.id,
      provider: input.provider.name,
      accepted,
      testFile,
      designFile,
      design,
      uncoveredCriteria: uncovered,
      attempts,
      mutation,
      droppedTests: dropped,
      durationMs: Math.max(0, clock() - started),
    })

  // ---- 1. Design (retried on malformed answers).
  let design: TestDesign | undefined
  let uncovered: string[] = []
  for (let n = 1; n <= input.maxAttempts && !design; n++) {
    log(`design: asking ${input.provider.name} (try ${n})`)
    try {
      const answer = await input.provider.complete({
        system: SYSTEM_PROMPT,
        prompt: designPrompt(ctx),
        schema: designJsonSchema,
      })
      ;({ design, uncovered } = parseDesign(answer, req.criteria))
    } catch (error) {
      attempts.push({
        attempt: n,
        stage: 'design',
        passed: false,
        output: (error as Error).message,
      })
    }
  }
  if (!design)
    return finish(
      false,
      null,
      req.criteria.map((c) => c.id),
      null,
    )
  await input.io.write(
    designFile,
    renderDesignMarkdown({
      requirementId: req.id,
      title: req.title,
      criteria: req.criteria,
      design,
      uncovered,
      provider: input.provider.name,
      testFile,
    }),
  )

  // ---- 2. Code + verification rounds.
  let previous: string | undefined
  let failure: Failure | undefined
  let mutation: TestgenReport['mutation'] = null
  for (let n = 1; n <= input.maxAttempts; n++) {
    const prompt =
      previous && failure ? fixPrompt(ctx, design, previous, failure) : codePrompt(ctx, design)
    log(`code: attempt ${n}/${input.maxAttempts}${failure ? ` (fixing ${failure.stage})` : ''}`)
    let code: string
    try {
      const answer = parseCodeAnswer(
        await input.provider.complete({ system: SYSTEM_PROMPT, prompt }),
      )
      const repaired = fixImports(answer.code, ctx.sources)
      if (repaired.fixed.length > 0) log(`  fixed imports: ${repaired.fixed.join(', ')}`)
      code = `${repaired.code}\n`
      // Only a bug report when the model kept the failing file unchanged, as the prompt asks;
      // small models also use the field for their own mistakes.
      if (answer.suspectedBug.trim() !== '' && failure?.stage === 'test' && code === previous) {
        attempts.push({
          attempt: n,
          stage: 'test',
          passed: false,
          output: `suspected implementation bug: ${answer.suspectedBug}`,
          code,
        })
        break
      }
    } catch (error) {
      failure = { stage: 'code', output: `invalid answer: ${(error as Error).message}` }
      attempts.push({ attempt: n, stage: 'code', passed: false, output: failure.output })
      continue
    }
    previous = code

    const problem = precheck(code, req.id, subject.kind)
    if (problem) {
      failure = { stage: 'code', output: problem }
      attempts.push({ attempt: n, stage: 'code', passed: false, output: problem, code })
      continue
    }

    await input.io.write(testFile, code)
    failure = await verify(input, cwd, inWorkspace(testFile), (m) => {
      mutation = m
    })
    if (!failure) {
      attempts.push({ attempt: n, stage: 'done', passed: true, code })
      log(`accepted after ${n} attempt(s)`)
      return finish(true, design, uncovered, mutation)
    }
    log(`  ✖ ${failure.stage}`)
    attempts.push({
      attempt: n,
      stage: failure.stage,
      passed: false,
      output: failure.output.slice(-4000),
      code,
    })
  }

  // ---- 3. Salvage: keep the passing tests of the last file, report the failing ones.
  if (previous && failure?.stage === 'test' && subject.expect === 'pass') {
    const salvaged = await salvage(input, cwd, testFile, previous, (m) => {
      mutation = m
    })
    if (salvaged) {
      attempts.push(salvaged.attempt)
      if (salvaged.accepted) {
        log(`accepted after salvage: dropped ${salvaged.dropped.length} failing test(s)`)
        return finish(true, design, uncovered, mutation, salvaged.dropped)
      }
    }
  }

  await input.io.remove(testFile)
  return finish(false, design, uncovered, mutation)
}

const VITEST_REPORT = 'reports/testgen/vitest.json'

async function salvage(
  input: GenerateInput,
  cwd: string,
  testFile: string,
  code: string,
  onMutation: (m: NonNullable<TestgenReport['mutation']>) => void,
): Promise<
  | {
      accepted: boolean
      dropped: { title: string; failure: string }[]
      attempt: TestgenReport['attempts'][number]
    }
  | undefined
> {
  let outcome: ReturnType<typeof vitestOutcome>
  try {
    outcome = vitestOutcome(await input.io.read(`${input.workspaceDir}/${VITEST_REPORT}`))
  } catch {
    return undefined
  }
  if (outcome.passed.length === 0 || outcome.failed.length === 0) return undefined
  const { code: kept, removed } = removeTests(code, new Set(outcome.failed.map((f) => f.title)))
  if (removed.length !== outcome.failed.length) return undefined // could not locate every failing test

  const dropped = outcome.failed.map((f) => ({ title: f.title, failure: f.message }))
  input.log?.(
    `salvage: keeping ${outcome.passed.length} passing test(s), dropping ${removed.length}`,
  )
  await input.io.write(testFile, kept)
  const failure = await verify(
    input,
    cwd,
    testFile.slice(input.workspaceDir.length + 1),
    onMutation,
  )
  const attempt = {
    attempt: (input.maxAttempts ?? 0) + 1,
    stage: failure ? failure.stage : ('salvage' as const),
    passed: !failure,
    output: failure
      ? failure.output.slice(-4000)
      : `dropped ${removed.length} failing test(s): ${removed.join('; ')}`,
    code: kept,
  }
  return { accepted: !failure, dropped, attempt }
}

/**
 * Fail mode: the incident is not fixed, so the tests must fail — with assertion failures, which
 * show the bug, not with errors that show a broken test. Mutation testing does not apply.
 */
async function reproduces(
  input: GenerateInput,
  test: { code: number; output: string },
): Promise<Failure | undefined> {
  if (test.code === 0) {
    return {
      stage: 'test',
      output:
        'every test passes on the current code, so the tests do not reproduce the incident. Assert the expected behaviour that the bug breaks.',
    }
  }
  let outcome: ReturnType<typeof vitestOutcome>
  try {
    outcome = vitestOutcome(await input.io.read(`${input.workspaceDir}/${VITEST_REPORT}`))
  } catch {
    return { stage: 'test', output: test.output }
  }
  const broken = outcome.failed.filter((f) => !/AssertionError|expected/i.test(f.message))
  if (outcome.failed.length === 0 || broken.length > 0) {
    return {
      stage: 'test',
      output: `the tests are broken rather than failing on the bug:\n${test.output}`,
    }
  }
  return undefined
}

/** Runs typecheck → test → mutation for the generated file. Returns the first failure. */
async function verify(
  input: GenerateInput,
  cwd: string,
  testFileInWorkspace: string,
  onMutation: (m: NonNullable<TestgenReport['mutation']>) => void,
): Promise<Failure | undefined> {
  const typecheck = await input.runner.capture('npm', ['run', 'typecheck'], { cwd })
  if (typecheck.code !== 0) return { stage: 'typecheck', output: typecheck.output }

  // The JSON report tells the salvage step which tests passed.
  const test = await input.runner.capture(
    'npx',
    [
      'vitest',
      'run',
      testFileInWorkspace,
      '--reporter=default',
      '--reporter=json',
      `--outputFile.json=${VITEST_REPORT}`,
    ],
    { cwd },
  )
  if (input.subject?.expect === 'fail') return reproduces(input, test)
  if (test.code !== 0) return { stage: 'test', output: test.output }

  if (input.skipMutation) return undefined
  const ws = input.workspaceDir
  const mutate = input.sources
    .filter((s) => /\.(?:[cm]?ts|vue)$/.test(s.path))
    .map((s) => s.path.slice(ws.length + 1))
  if (mutate.length === 0) return undefined

  let base: Record<string, unknown> = {}
  try {
    base = JSON.parse(await input.io.read(`${ws}/stryker.config.json`)) as Record<string, unknown>
  } catch {
    // No Stryker config in this workspace: use the defaults below.
  }
  await input.io.write(`${ws}/${VITEST_CONFIG}`, isolatedVitestConfig(testFileInWorkspace))
  await input.io.write(`${ws}/${STRYKER_CONFIG}`, isolatedStrykerConfig(base, mutate))
  try {
    const run = await input.runner.capture('npx', ['stryker', 'run', STRYKER_CONFIG], { cwd })
    if (run.code !== 0) return { stage: 'mutation', output: run.output }
    const result = countKills(await input.io.read(`${ws}/${STRYKER_REPORT}`))
    onMutation(result)
    if (result.killed === 0) {
      return {
        stage: 'mutation',
        output: `the generated tests kill none of ${result.total} mutants of ${mutate.join(', ')}: their assertions do not check the behaviour. Assert the exact expected results from the design.`,
      }
    }
    return undefined
  } finally {
    await input.io.remove(`${ws}/${VITEST_CONFIG}`)
    await input.io.remove(`${ws}/${STRYKER_CONFIG}`)
  }
}
