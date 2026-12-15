import { appendFile, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  CHECKS_FENCE,
  checkEnvironment,
  checksBlockOf,
  explorationRunSchema,
  explorerCheckpointSchema,
  requirementChecksSchema,
  testRunResultSchema,
  type BlackboxConfig,
  type BrowserDriver,
  type ExplorationRun,
  type ExplorerCheckpoint,
  type Finding,
  type LlmProvider,
  type ProcessRunner,
  type TestRunResult,
} from '@aqf/core'
import {
  createFileStore,
  createLlmPolicy,
  designTestRun,
  explore,
  minimizeFinding,
  readJournal,
  renderDesignMarkdown,
  STOP_FILE,
  renderRunMarkdown,
  replayFinding,
  requestStop,
  runDesign,
  type DesignJudge,
  type DesignRunResult,
  type Judge,
  type RequirementSpec,
} from '@aqf/explore'
import {
  checkAll,
  createJudgmentOracle,
  evaluateExpectations,
  evaluateUnspecified,
  findingKey,
  genericOracles,
  verdictOf,
} from '@aqf/oracle'
import { createProcessRunner } from '@aqf/runner'
import { parse as parseYaml } from 'yaml'
import { loadQaConfig } from '../config.ts'
import { errorGuessingHints, explorationProvider, judgmentCriteria } from './explore-llm.ts'
import type { CommandResult } from './req-lint.ts'

/** How the explorer picks actions (track B4): the deterministic baseline or the local LLM. */
export type ExplorePolicy = 'deterministic' | 'llm'
/** The judgment oracle (§5.2): off, criteria without ```qa-checks only, or every criterion. */
export type JudgeMode = 'off' | 'unchecked' | 'all'

/** LLM choices of one run, saved as `options.json` so `qa explore resume` repeats them. */
export interface LlmRunOptions {
  policy?: ExplorePolicy
  /** Charter file (SBTM), relative to cwd. */
  charter?: string
  judge?: JudgeMode
  /** Overrides `blackbox.llm.model`. */
  model?: string
  /** For tests: the model instead of the local runtime. */
  llm?: LlmProvider
}

export interface ExploreRunOptions extends LlmRunOptions {
  cwd: string
  env: string
  /** Folder for runs; default qa.config `blackbox.runsDir`. */
  out?: string
  runId?: string
  maxSteps?: number
  /** Design mode: requirements whose ```qa-checks rows run after the exploration. */
  requirements?: readonly string[]
  summary?: string
  /** For tests: a driver instead of Playwright. */
  driver?: BrowserDriver
  /** For tests: how long failing design expectations are re-checked (default 3000 ms). */
  expectTimeoutMs?: number
  runner?: ProcessRunner
  now?: () => Date
}

const refuse = (lines: string[]): CommandResult => ({
  exitCode: 1,
  stdout: `${lines.join('\n')}\n탐색을 시작하지 않았습니다.\n`,
})

function defaultRunId(now: Date): string {
  const stamp = now.toISOString().replaceAll(/[-:]/g, '').replace('T', '-').slice(0, 15)
  return `${stamp}-${Math.random().toString(36).slice(2, 6)}`
}

/** The Playwright driver is loaded only here, so the rest of the CLI never needs a browser. */
export async function playwrightDriver(): Promise<BrowserDriver> {
  try {
    const { createPlaywrightDriver } = await import('@aqf/browser')
    return createPlaywrightDriver()
  } catch (error) {
    throw new Error(
      `브라우저 드라이버를 불러오지 못했습니다 (${(error as Error).message}). ` +
        '`npm i -D @playwright/test && npx playwright install chromium` 후 다시 실행하세요.',
      { cause: error },
    )
  }
}

/** The generic oracles and verdict rules of @aqf/oracle, wired for the explorer (ADR-023). */
export const genericJudge: Judge = {
  check: (input) => checkAll(genericOracles(), input),
  verdictOf: (result) => verdictOf(result),
  key: findingKey,
}

/** Generic + specification + consistency oracles for design rows (track B3). */
export const designJudge: DesignJudge = {
  ...genericJudge,
  verdictOf: (result, reproduction) => verdictOf(result, reproduction),
  expect: (expectations, ctx) => evaluateExpectations(expectations, ctx),
  unspecified: (acceptedIf, title, ctx) => evaluateUnspecified(acceptedIf, title, ctx),
}

/**
 * The verification hints (```qa-checks) of requirement documents. A requirement without hints
 * is an error: design mode cannot test what it cannot reach.
 */
export async function loadRequirementSpecs(
  cwd: string,
  ids: readonly string[],
  dir = 'requirements',
  /** With the judgment oracle on, a requirement without hints is judged instead of tested. */
  allowMissing = false,
): Promise<RequirementSpec[]> {
  const specs: RequirementSpec[] = []
  for (const id of ids) {
    if (!/^REQ-\d{3,}$/.test(id)) throw new Error(`not a requirement id: ${id}`)
    const markdown = await readFile(resolve(cwd, dir, `${id}.md`), 'utf8')
    const block = checksBlockOf(markdown)
    if (block === undefined && allowMissing) continue
    if (block === undefined)
      throw new Error(`${id}: no \`\`\`${CHECKS_FENCE} block (docs/blackbox-qa.md §4.3)`)
    const parsed = requirementChecksSchema.safeParse(parseYaml(block))
    if (!parsed.success) {
      throw new Error(
        `${id}: invalid ${CHECKS_FENCE}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      )
    }
    specs.push({ requirement: id, checks: parsed.data })
  }
  return specs
}

export interface ExplorationOptions extends LlmRunOptions {
  cwd: string
  config: BlackboxConfig
  env: string
  /** Folder for runs, relative to cwd. */
  out: string
  runId: string
  /** Exploration steps; 0 = design rows only. */
  maxSteps?: number
  /** Requirements to test in design mode (their ```qa-checks blocks). */
  requirements?: readonly string[]
  /** Charter permission for irreversible actions (mutable environments that are reset). */
  allowRisky?: boolean
  driver?: BrowserDriver
  /** How long failing design expectations are re-checked (default 3000 ms). */
  expectTimeoutMs?: number
  /** `qa explore resume`: continue the exploration from its checkpoint. */
  resumeFrom?: ExplorerCheckpoint
  runner: ProcessRunner
  now?: () => Date
}

export type ExplorationResult =
  | { ok: true; run: ExplorationRun; dir: string; design?: TestRunResult }
  | { ok: false; reasons: string[] }

const countVerdicts = (findings: readonly Finding[], pass: number, notVerified: number) => ({
  confirmed: findings.filter((f) => f.verdict === 'confirmed').length,
  suspected: findings.filter((f) => f.verdict === 'suspected').length,
  'spec-question': findings.filter((f) => f.verdict === 'spec-question').length,
  pass,
  'not-verified': notVerified,
})

/**
 * One exploration of a declared environment: the safety check, the reset before and after, the
 * deterministic explorer with the generic oracles, replays of its findings (ADR-025), the design
 * rows of the given requirements (track B3), and `report.md`, `findings.json`, `design.md`,
 * `results.json`. Shared by `run` and `eval`.
 */
export async function runExploration(options: ExplorationOptions): Promise<ExplorationResult> {
  const { config } = options
  const declared = config.environments.find((e) => e.name === options.env)
  if (!declared) {
    const names = config.environments.map((e) => e.name).join(', ') || '(없음)'
    return {
      ok: false,
      reasons: [
        `환경 "${options.env}" 이(가) qa.config blackbox.environments 에 없습니다. 선언된 환경: ${names}`,
      ],
    }
  }
  const check = checkEnvironment(declared, config)
  if (!check.ok) return { ok: false, reasons: check.reasons }
  const environment = check.environment
  if (!/^[\w-]+$/.test(options.runId)) {
    return { ok: false, reasons: [`run id must be letters, digits, _ or -: ${options.runId}`] }
  }
  let specs: RequirementSpec[] = []
  try {
    specs = await loadRequirementSpecs(
      options.cwd,
      options.requirements ?? [],
      'requirements',
      (options.judge ?? 'off') !== 'off',
    )
  } catch (error) {
    return { ok: false, reasons: [(error as Error).message] }
  }

  const reset = async (when: string) => {
    if (!environment.resetCommand) return true
    const code = await options.runner.run('sh', ['-c', environment.resetCommand], {
      cwd: options.cwd,
    })
    if (code !== 0) process.stdout.write(`resetCommand (${when}) exit ${code}\n`)
    return code === 0
  }
  if (!(await reset('before'))) {
    return { ok: false, reasons: [`resetCommand 가 실패했습니다: ${environment.resetCommand}`] }
  }

  const store = await createFileStore(resolve(options.cwd, options.out, options.runId))
  const saved: Omit<LlmRunOptions, 'llm'> & {
    requirements?: readonly string[]
    maxSteps?: number
  } = {
    policy: options.policy ?? 'deterministic',
    judge: options.judge ?? 'off',
    ...(options.charter ? { charter: options.charter } : {}),
    ...(options.model ? { model: options.model } : {}),
    ...(options.requirements ? { requirements: options.requirements } : {}),
    ...(options.maxSteps !== undefined ? { maxSteps: options.maxSteps } : {}),
  }
  if (!options.resumeFrom) {
    await writeFile(join(store.dir, 'options.json'), `${JSON.stringify(saved, null, 2)}\n`)
  }
  const usesLlm = saved.policy === 'llm' || saved.judge !== 'off'
  let llm: LlmProvider | undefined
  if (usesLlm) {
    llm =
      options.llm ??
      explorationProvider(
        (await loadQaConfig(options.cwd)).testgen,
        config.llm,
        options.model ? { model: options.model } : {},
      )
  }
  let charterText: string | undefined
  if (options.charter) {
    try {
      charterText = await readFile(resolve(options.cwd, options.charter), 'utf8')
    } catch (error) {
      return { ok: false, reasons: [`차터를 읽지 못했습니다: ${(error as Error).message}`] }
    }
  }
  const budgets = {
    ...config.budgets,
    ...(options.maxSteps !== undefined ? { maxSteps: options.maxSteps } : {}),
  }
  const driver = options.driver ?? (await playwrightDriver())
  const now = options.now ?? (() => new Date())
  const started = now().getTime()

  // ---- 1. Exploration with the generic oracles (skipped with --max-steps 0).
  let run: ExplorationRun | undefined
  let judgmentUsage = { calls: 0, tokens: 0 }
  if (budgets.maxSteps > 0) {
    const policy =
      saved.policy === 'llm' && llm
        ? createLlmPolicy({
            provider: llm,
            ...(charterText ? { charter: charterText } : {}),
            hints: await errorGuessingHints(options.cwd),
            maxCandidates: config.llm.maxCandidates,
            consultEvery: config.llm.consultEvery,
            budgets,
            ...(options.resumeFrom ? { spent: options.resumeFrom.usage } : {}),
          })
        : undefined
    let judge: Judge = genericJudge
    let judgment: ReturnType<typeof createJudgmentOracle> | undefined
    if (saved.judge !== 'off' && llm) {
      let criteria
      try {
        criteria = await judgmentCriteria(
          options.cwd,
          options.requirements ?? [],
          saved.judge === 'all' ? 'all' : 'unchecked',
        )
      } catch (error) {
        return { ok: false, reasons: [(error as Error).message] }
      }
      // Its own call budget: half of maxLlmCalls, so the policy keeps the other half (§4.5).
      const oracle = createJudgmentOracle({
        provider: llm,
        criteria,
        maxCalls: Math.floor(budgets.maxLlmCalls / 2),
      })
      judgment = oracle
      judge = { ...genericJudge, check: (input) => checkAll([...genericOracles(), oracle], input) }
    }
    run = await explore({
      runId: options.runId,
      environment,
      driver,
      judge,
      store,
      budgets,
      artifactPath: store.artifactPath,
      ...(options.allowRisky ? { candidateOptions: { allowRisky: true } } : {}),
      ...(policy ? { policy } : {}),
      ...(options.resumeFrom ? { resumeFrom: options.resumeFrom } : {}),
      now,
    })
    if (judgment) judgmentUsage = judgment.usage()
  }

  // ---- 2. Replay every exploration finding without the LLM; confirm only full reproductions.
  const replay = {
    environment,
    driver,
    judge: genericJudge,
    reset: () => reset('replay'),
    attempts: budgets.maxReplayAttempts,
  }
  let replaySteps = 0
  const explored: Finding[] = []
  for (const finding of run?.findings ?? []) {
    const reproduction = await replayFinding(finding, replay)
    replaySteps += reproduction.steps
    const verdict = verdictOf(
      {
        oracle: finding.oracle,
        kind: 'generic',
        passed: false,
        expected: finding.expected,
        source: finding.source,
        actual: finding.actual,
        deterministic: finding.severity === 'sev3',
        environmentError: false,
      },
      reproduction,
    )
    let actions = finding.actions
    let steps = finding.steps
    if (verdict === 'confirmed' && actions.length > 1) {
      const minimized = await minimizeFinding(finding, replay)
      replaySteps += minimized.steps
      steps = steps.slice(steps.length - minimized.actions.length)
      actions = minimized.actions
    }
    explored.push({
      ...finding,
      verdict: verdict === 'confirmed' ? 'confirmed' : 'suspected',
      reproduction: { attempts: reproduction.attempts, reproduced: reproduction.reproduced },
      actions,
      steps,
    })
  }

  // ---- 3. Design rows of the requirements (specification + consistency oracles).
  let design: DesignRunResult | undefined
  if (specs.length > 0) {
    design = await runDesign({
      environment,
      driver,
      judge: designJudge,
      specs,
      reset: () => reset('row'),
      replayAttempts: budgets.maxReplayAttempts,
      runId: options.runId,
      firstFindingNumber: explored.length + 1,
      artifactPath: store.artifactPath,
      onDesign: (rows) => writeFile(join(store.dir, 'design.md'), renderDesignMarkdown(rows)),
      ...(options.expectTimeoutMs !== undefined
        ? { expectTimeoutMs: options.expectTimeoutMs }
        : {}),
    })
  }
  await reset('after')

  // ---- 4. One run summary.
  const finished = now()
  const findings = [...explored, ...(design?.findings ?? [])]
  const designPass = design?.rows.filter((r) => r.status === 'pass').length ?? 0
  const notVerified = [...(run?.notVerified ?? []), ...(design?.notVerified ?? [])]
  const merged = explorationRunSchema.parse({
    id: options.runId,
    environment: environment.name,
    baseUrl: environment.baseUrl,
    mode: design ? 'design' : 'explore',
    policy: run?.policy ?? 'deterministic',
    startedAt: run?.startedAt ?? new Date(started).toISOString(),
    finishedAt: finished.toISOString(),
    stopReason: run?.stopReason ?? 'goal-reached',
    usage: {
      steps: (run?.usage.steps ?? 0) + replaySteps + (design?.steps ?? 0),
      llmCalls: (run?.usage.llmCalls ?? 0) + judgmentUsage.calls,
      tokens: (run?.usage.tokens ?? 0) + judgmentUsage.tokens,
      wallMs: finished.getTime() - started,
    },
    coverage: {
      states: run?.coverage.states ?? 0,
      transitions: run?.coverage.transitions ?? 0,
      transitionPairs: run?.coverage.transitionPairs ?? 0,
      designRows: design?.rows.length ?? 0,
    },
    verdicts: countVerdicts(findings, (run?.verdicts.pass ?? 0) + designPass, notVerified.length),
    notVerified,
    findings,
  })
  await store.saveRun(merged)
  await writeFile(join(store.dir, 'findings.json'), `${JSON.stringify(merged.findings, null, 2)}\n`)
  await writeFile(join(store.dir, 'report.md'), renderRunMarkdown(merged))
  let results: TestRunResult | undefined
  if (design) {
    results = testRunResultSchema.parse(designTestRun(design.rows, started, finished.getTime()))
    await writeFile(join(store.dir, 'results.json'), `${JSON.stringify(results, null, 2)}\n`)
  }
  return { ok: true, run: merged, dir: store.dir, ...(results ? { design: results } : {}) }
}

/**
 * `qa explore run --env <name>` (docs/blackbox-qa.md §11, track B1): explores a declared,
 * non-production environment with the deterministic policy and the generic oracles.
 * Findings do not fail the command yet; refusing to start does.
 */
export async function exploreRun(options: ExploreRunOptions): Promise<CommandResult> {
  const config = (await loadQaConfig(options.cwd)).blackbox
  const now = options.now ?? (() => new Date())
  const result = await runExploration({
    cwd: options.cwd,
    config,
    env: options.env,
    out: options.out ?? config.runsDir,
    runId: options.runId ?? defaultRunId(now()),
    ...(options.maxSteps !== undefined ? { maxSteps: options.maxSteps } : {}),
    ...(options.requirements ? { requirements: options.requirements } : {}),
    ...(options.driver ? { driver: options.driver } : {}),
    ...(options.expectTimeoutMs !== undefined ? { expectTimeoutMs: options.expectTimeoutMs } : {}),
    ...llmRunOptions(options),
    runner: options.runner ?? createProcessRunner(),
    now,
  })
  if (!result.ok) return refuse(result.reasons)
  const markdown = renderRunMarkdown(result.run)
  if (options.summary) await appendFile(options.summary, markdown)
  return { exitCode: 0, stdout: `${markdown}\n결과: ${result.dir}\n` }
}

/** The LLM-related options that are set (exactOptionalPropertyTypes-safe spread). */
export function llmRunOptions(options: LlmRunOptions): LlmRunOptions {
  return {
    ...(options.policy ? { policy: options.policy } : {}),
    ...(options.charter ? { charter: options.charter } : {}),
    ...(options.judge ? { judge: options.judge } : {}),
    ...(options.model ? { model: options.model } : {}),
    ...(options.llm ? { llm: options.llm } : {}),
  }
}

export interface ExploreControlOptions {
  cwd: string
  runId: string
  out?: string
  /** For tests. */
  driver?: BrowserDriver
  llm?: LlmProvider
  runner?: ProcessRunner
  now?: () => Date
}

async function runDir(options: ExploreControlOptions): Promise<string> {
  if (!/^[\w-]+$/.test(options.runId)) throw new Error(`not a run id: ${options.runId}`)
  const config = (await loadQaConfig(options.cwd)).blackbox
  return resolve(options.cwd, options.out ?? config.runsDir, options.runId)
}

/** `qa explore stop <run-id>`: the run stops at its next step (§9.5). */
export async function exploreStop(options: ExploreControlOptions): Promise<CommandResult> {
  const dir = await runDir(options)
  try {
    await readFile(join(dir, 'journal.ndjson'), 'utf8')
  } catch {
    return { exitCode: 1, stdout: `실행 ${options.runId} 을(를) 찾지 못했습니다: ${dir}\n` }
  }
  await requestStop(dir)
  return { exitCode: 0, stdout: `중지를 요청했습니다: ${options.runId} (다음 단계에서 멈춥니다)\n` }
}

/**
 * `qa explore resume <run-id>` (§4.5): continues a stopped or interrupted exploration from its
 * checkpoint with the options it started with (`options.json`), then replays and reports as usual.
 */
export async function exploreResume(options: ExploreControlOptions): Promise<CommandResult> {
  const dir = await runDir(options)
  let saved: Omit<LlmRunOptions, 'llm'> & { requirements?: string[]; maxSteps?: number }
  let checkpoint: ExplorerCheckpoint
  let env: string
  try {
    const journal = await readJournal(dir)
    const start = journal.find((e) => e.type === 'start')
    if (!start || start.type !== 'start') throw new Error('journal has no start event')
    env = start.environment
    saved = JSON.parse(await readFile(join(dir, 'options.json'), 'utf8'))
    checkpoint = explorerCheckpointSchema.parse(
      JSON.parse(await readFile(join(dir, 'checkpoint.json'), 'utf8')),
    )
  } catch (error) {
    return {
      exitCode: 1,
      stdout: `실행 ${options.runId} 을(를) 이어서 할 수 없습니다: ${(error as Error).message}\n`,
    }
  }
  const config = (await loadQaConfig(options.cwd)).blackbox
  const now = options.now ?? (() => new Date())
  // A STOP request belongs to the stopped session, not to this one.
  await rm(join(dir, STOP_FILE), { force: true })
  const result = await runExploration({
    cwd: options.cwd,
    config,
    env,
    out: options.out ?? config.runsDir,
    runId: options.runId,
    ...(saved.maxSteps !== undefined ? { maxSteps: saved.maxSteps } : {}),
    ...(saved.requirements ? { requirements: saved.requirements } : {}),
    ...llmRunOptions({ ...saved, ...(options.llm ? { llm: options.llm } : {}) }),
    ...(options.driver ? { driver: options.driver } : {}),
    resumeFrom: checkpoint,
    runner: options.runner ?? createProcessRunner(),
    now,
  })
  if (!result.ok) return refuse(result.reasons)
  const markdown = renderRunMarkdown(result.run)
  return { exitCode: 0, stdout: `${markdown}\n결과: ${result.dir}\n` }
}
