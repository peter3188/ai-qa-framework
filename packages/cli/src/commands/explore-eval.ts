import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  CONTROL_SCENARIO,
  evalReportSchema,
  faultCatalogSchema,
  type BrowserDriver,
  type EvalRun,
  type FaultCatalog,
  type ProcessRunner,
} from '@aqf/core'
import {
  evalRunOf,
  renderEvalMarkdown,
  scenarios,
  shard,
  summarize,
  type Labels,
} from '@aqf/explore'
import { createProcessRunner } from '@aqf/runner'
import { parse as parseYaml } from 'yaml'
import { loadQaConfig } from '../config.ts'
import { llmRunOptions, runExploration, type LlmRunOptions } from './explore.ts'
import type { CommandResult } from './req-lint.ts'

export interface ExploreEvalOptions extends LlmRunOptions {
  cwd: string
  /** Fault catalog (docs/blackbox-qa.md §10.2), e.g. evals/blackbox/faults.yaml. */
  faults: string
  repeat?: number
  /** Only these faults (the control build always runs unless `control` is false). */
  only?: readonly string[]
  control?: boolean
  /** `k/n`: run every n-th scenario starting at k (CI matrix). */
  shard?: string
  maxSteps?: number
  labels?: string
  out?: string
  summary?: string
  /** For tests. */
  driver?: () => BrowserDriver
  runner?: ProcessRunner
  now?: () => Date
}

const fail = (message: string): CommandResult => ({ exitCode: 1, stdout: `${message}\n` })

async function readCatalog(path: string): Promise<FaultCatalog> {
  return faultCatalogSchema.parse(parseYaml(await readFile(path, 'utf8')))
}

async function readLabels(path: string | undefined): Promise<Labels> {
  if (!path) return {}
  const data: unknown = parseYaml(await readFile(path, 'utf8'))
  if (!data || typeof data !== 'object') return {}
  return Object.fromEntries(
    Object.entries(data).filter(
      (entry): entry is [string, string | null] =>
        entry[1] === null || typeof entry[1] === 'string',
    ),
  )
}

/** `k/n` → [k, n] with 1 ≤ k ≤ n. */
export function parseShard(value: string): [number, number] | undefined {
  const match = /^(\d+)\/(\d+)$/.exec(value)
  if (!match) return undefined
  const k = Number(match[1])
  const n = Number(match[2])
  return k >= 1 && k <= n ? [k, n] : undefined
}

/** `{faults}` and `{seed}` of the catalog's apply command. Fault ids are validated, so safe. */
export function applyCommand(template: string, scenario: string, seed: number): string {
  const faults = scenario === CONTROL_SCENARIO ? '' : scenario
  return template.replaceAll('{faults}', faults).replaceAll('{seed}', String(seed))
}

async function write(
  cwd: string,
  out: string,
  runs: EvalRun[],
  catalog: FaultCatalog,
  environment: string,
  now: () => Date,
  summary?: string,
  policy = 'deterministic',
): Promise<CommandResult> {
  const report = summarize(catalog, runs, {
    environment,
    policy,
    generatedAt: now().toISOString(),
  })
  const dir = resolve(cwd, out)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'eval.json'), `${JSON.stringify(report, null, 2)}\n`)
  const markdown = renderEvalMarkdown(report)
  await writeFile(join(dir, 'eval.md'), markdown)
  if (summary) await appendFile(summary, markdown)
  return { exitCode: 0, stdout: `${markdown}\n결과: ${join(dir, 'eval.json')}\n` }
}

/**
 * `qa explore eval` (docs/blackbox-qa.md §10, track B2): explores the fault-injected target once
 * per scenario (control build + each fault) and repeat, recognises the injected faults among the
 * findings, and writes eval.json (core schema) and eval.md.
 */
export async function exploreEval(options: ExploreEvalOptions): Promise<CommandResult> {
  const catalog = await readCatalog(resolve(options.cwd, options.faults))
  const config = (await loadQaConfig(options.cwd)).blackbox
  const labels = await readLabels(options.labels && resolve(options.cwd, options.labels))
  const repeat = options.repeat ?? 3
  if (!Number.isInteger(repeat) || repeat < 1) return fail('--repeat must be a positive integer')
  const unknown = (options.only ?? []).filter((id) => !catalog.faults.some((f) => f.id === id))
  if (unknown.length > 0) return fail(`카탈로그에 없는 결함: ${unknown.join(', ')}`)
  let list = scenarios(catalog, options.only)
  if (options.control === false) list = list.filter((s) => s !== CONTROL_SCENARIO)
  if (options.shard !== undefined) {
    const parsed = parseShard(options.shard)
    if (!parsed) return fail(`--shard must look like 1/4 (got ${options.shard})`)
    list = shard(list, ...parsed)
  }

  const runner = options.runner ?? createProcessRunner()
  const now = options.now ?? (() => new Date())
  const out = options.out ?? 'reports/explore-eval'
  const runs: EvalRun[] = []
  let policy: string = options.policy ?? 'deterministic'
  for (const scenario of list) {
    for (let r = 1; r <= repeat; r++) {
      const command = applyCommand(catalog.target.apply, scenario, r)
      const code = await runner.run('sh', ['-c', command], { cwd: options.cwd })
      if (code !== 0) return fail(`결함 적용 명령이 실패했습니다 (exit ${code}): ${command}`)
      const runId = `eval-${scenario.toLowerCase()}-r${r}`
      process.stdout.write(`▶ ${scenario} #${r}\n`)
      const result = await runExploration({
        cwd: options.cwd,
        config,
        env: catalog.target.environment,
        out: join(out, 'runs'),
        runId,
        maxSteps: options.maxSteps ?? catalog.target.maxSteps,
        requirements: catalog.target.requirements,
        allowRisky: catalog.target.allowRisky,
        ...(options.driver ? { driver: options.driver() } : {}),
        ...llmRunOptions(options),
        runner,
        now,
      })
      if (!result.ok) return fail(`${result.reasons.join('\n')}\n평가를 중단했습니다.`)
      policy = result.run.policy
      runs.push(evalRunOf(scenario, r, result.run, catalog, labels))
    }
  }
  // Leave the target without faults.
  await runner.run('sh', ['-c', applyCommand(catalog.target.apply, CONTROL_SCENARIO, 1)], {
    cwd: options.cwd,
  })
  return write(
    options.cwd,
    out,
    runs,
    catalog,
    catalog.target.environment,
    now,
    options.summary,
    policy,
  )
}

export interface ExploreEvalMergeOptions {
  cwd: string
  faults: string
  /** eval.json files of shards. */
  inputs: readonly string[]
  out?: string
  summary?: string
  now?: () => Date
}

/** `qa explore eval merge`: one report from the eval.json of several shards. */
export async function exploreEvalMerge(options: ExploreEvalMergeOptions): Promise<CommandResult> {
  if (options.inputs.length === 0) return fail('explore eval merge needs eval.json files')
  const catalog = await readCatalog(resolve(options.cwd, options.faults))
  const runs: EvalRun[] = []
  const policies = new Set<string>()
  for (const input of options.inputs) {
    const path = resolve(options.cwd, input)
    const report = evalReportSchema.parse(JSON.parse(await readFile(path, 'utf8')))
    runs.push(...report.runs)
    policies.add(report.policy)
  }
  if (policies.size > 1)
    return fail(`정책이 다른 결과는 합칠 수 없습니다: ${[...policies].join(', ')}`)
  const seen = new Set<string>()
  for (const run of runs) {
    const key = `${run.scenario}#${run.repeat}`
    if (seen.has(key)) return fail(`같은 실행이 두 번 있습니다: ${key}`)
    seen.add(key)
  }
  return write(
    options.cwd,
    options.out ?? 'reports/explore-eval',
    runs,
    catalog,
    catalog.target.environment,
    options.now ?? (() => new Date()),
    options.summary,
    [...policies][0],
  )
}
