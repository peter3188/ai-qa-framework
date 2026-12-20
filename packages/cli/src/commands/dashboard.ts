import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, matchesGlob, resolve } from 'node:path'
import {
  DASHBOARD_SCHEMA_VERSION,
  dashboardIndexSchema,
  evalReportSchema,
  gateReportSchema,
  impactReportSchema,
  mutationScore,
  runSnapshotSchema,
  traceRefsOf,
  traceReportSchema,
  type BlackboxEvalSummary,
  type DashboardIndex,
  type EvalReport,
  type GateReport,
  type ImpactReport,
  type MutationRun,
  type RunInfo,
  type RunSnapshot,
  type TestRunResult,
  type TraceReport,
} from '@aqf/core'
import { discoverProjects } from '@aqf/impact'
import { lintIncidents, loadIncidentFiles, type Incident } from '@aqf/incidents'
import {
  fromPlaywrightJson,
  fromStrykerJson,
  fromVitestJson,
  strykerWorkspaceOf,
} from '@aqf/runner'
import { loadQaConfig } from '../config.ts'
import { loadDeclaredReports } from '../reports.ts'
import type { CommandResult } from './req-lint.ts'

export interface SnapshotInput {
  run: RunInfo
  runs: readonly TestRunResult[]
  gate?: GateReport
  trace?: TraceReport
  impact?: ImpactReport
  mutation: readonly MutationRun[]
  incidents: readonly Incident[]
  /** Unit test files and E2E specs that exist, to show how much the impact analysis skipped. */
  totals?: { unitTests: number; specs: number }
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0)

/** One CI run → dashboard snapshot. Pure. */
export function buildSnapshot(input: SnapshotInput): RunSnapshot {
  const tests = input.runs.flatMap((r) => r.results.tests)
  const summaries = input.runs.map((r) => r.results.summary)
  const mutants = input.mutation.flatMap((m) => m.files.flatMap((f) => f.mutants))

  const mutationFiles = input.mutation
    .flatMap((m) => m.files)
    .map((file) => {
      const score = mutationScore(file.mutants)
      return {
        path: file.path,
        score: score.score,
        detected: score.detected,
        undetected: score.undetected,
      }
    })
    .sort((a, b) => (a.score ?? 101) - (b.score ?? 101) || a.path.localeCompare(b.path))

  const impact = input.impact
  const ref = (t: (typeof tests)[number]) => ({
    name: t.name,
    ...(t.filePath ? { filePath: t.filePath } : {}),
  })

  return runSnapshotSchema.parse({
    schemaVersion: DASHBOARD_SCHEMA_VERSION,
    run: input.run,
    metrics: {
      tests: sum(summaries.map((s) => s.tests)),
      failedTests: sum(summaries.map((s) => s.failed)),
      skippedTests: sum(summaries.map((s) => s.skipped + s.pending)),
      flakyTests: tests.filter((t) => t.flaky).length,
      diffCoverage: input.gate?.metrics.diffCoverage ?? null,
      lineCoverage: input.gate?.metrics.lineCoverage ?? null,
      mutationScore: mutationScore(mutants).score,
      criteriaCoverage: input.trace?.summary.criteriaCoverage ?? null,
      selectedUnitTests: impact ? sum(impact.unit.projects.map((p) => p.tests.length)) : null,
      totalUnitTests: input.totals?.unitTests ?? null,
    },
    gate: input.gate
      ? {
          passed: input.gate.passed,
          rules: input.gate.rules.map((rule) => ({
            id: rule.id,
            title: rule.title,
            level: rule.level,
            status: rule.status,
            summary: rule.summary,
          })),
        }
      : null,
    requirements: (input.trace?.requirements ?? []).map((req) => ({
      id: req.id,
      title: req.title,
      priority: req.priority,
      status: req.status,
      criteria: req.criteria.map((c) => ({
        id: c.id,
        text: c.text,
        status: c.status,
        tests: c.tests.length,
      })),
    })),
    impact: impact
      ? {
          changedFiles: impact.changedFiles.length,
          fullRun: impact.fullRunReasons.length > 0,
          unitMode: impact.unit.mode,
          e2eMode: impact.e2e.mode,
          selectedSpecs: sum(impact.e2e.projects.map((p) => p.specs.length)),
          totalSpecs: input.totals?.specs ?? null,
          requirements: impact.requirements.map((r) => r.id),
        }
      : null,
    mutation: mutationFiles,
    incidents: input.incidents.map((incident) => ({
      id: incident.id,
      title: incident.title,
      severity: incident.severity,
      status: incident.status,
      occurredAt: incident.occurredAt,
      tests: tests
        .filter((t) => traceRefsOf(t).some((r) => r.id === incident.id))
        .map((t) => ({ ...ref(t), status: t.status })),
    })),
    flaky: tests.filter((t) => t.flaky).map(ref),
  })
}

/**
 * Adds a snapshot to the history. The same run id replaces the old entry (re-runs).
 * Keeps the newest `keep` runs; returns the ids whose snapshot files can be deleted.
 */
export function appendRun(
  index: DashboardIndex | undefined,
  snapshot: RunSnapshot,
  options: { keep: number; now: Date },
): { index: DashboardIndex; removed: string[] } {
  const summary = {
    ...snapshot.run,
    passed: snapshot.gate?.passed ?? null,
    metrics: snapshot.metrics,
  }
  const runs = [summary, ...(index?.runs ?? []).filter((r) => r.id !== summary.id)].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  )
  const kept = runs.slice(0, Math.max(1, options.keep))
  return {
    index: dashboardIndexSchema.parse({
      schemaVersion: DASHBOARD_SCHEMA_VERSION,
      updatedAt: options.now.toISOString(),
      runs: kept,
      ...(index?.blackbox ? { blackbox: index.blackbox } : {}),
    }),
    removed: runs.slice(kept.length).map((r) => r.id),
  }
}

/** Identity of the explore workflow run that produced an eval (from the workflow, not the file). */
export type EvalRunInfo = Pick<BlackboxEvalSummary, 'id' | 'sha' | 'ref' | 'createdAt'> & {
  url?: string
}

/** `eval.json` → one dashboard history entry (track B6). Pure. */
export function summarizeEval(report: EvalReport, run: EvalRunInfo): BlackboxEvalSummary {
  const findings = { confirmed: 0, suspected: 0, 'spec-question': 0 }
  for (const f of report.runs.flatMap((r) => r.findings)) findings[f.verdict]++
  return {
    ...run,
    policy: report.policy,
    environment: report.environment,
    metrics: report.metrics,
    findings,
    faults: report.faults,
  }
}

/** Adds an evaluation to the index (newest first, at most `keep` per policy). Runs are kept. */
export function appendEval(
  index: DashboardIndex | undefined,
  summary: BlackboxEvalSummary,
  options: { keep: number; now: Date },
): DashboardIndex {
  const all = [summary, ...(index?.blackbox ?? []).filter((e) => e.id !== summary.id)].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt),
  )
  const perPolicy = new Map<string, number>()
  const kept = all.filter((e) => {
    const n = (perPolicy.get(e.policy) ?? 0) + 1
    perPolicy.set(e.policy, n)
    return n <= Math.max(1, options.keep)
  })
  return dashboardIndexSchema.parse({
    schemaVersion: DASHBOARD_SCHEMA_VERSION,
    updatedAt: options.now.toISOString(),
    runs: index?.runs ?? [],
    blackbox: kept,
  })
}

/**
 * `qa dashboard publish --eval` — records a black-box evaluation in the data directory's
 * `index.json`. The run identity is required and comes from the workflow (trusted); the report is
 * validated with the core schema first.
 */
export async function dashboardPublishEval(options: {
  cwd: string
  eval: string
  data: string
  keep: number
  run: Omit<EvalRunInfo, 'createdAt'>
  now?: Date
}): Promise<CommandResult> {
  const read = async (path: string) => JSON.parse(await readFile(path, 'utf8')) as unknown
  const report = evalReportSchema.safeParse(await read(resolve(options.cwd, options.eval)))
  if (!report.success) {
    return {
      exitCode: 1,
      stdout: `invalid eval report: ${report.error.issues[0]?.message ?? ''}\n`,
    }
  }
  const now = options.now ?? new Date()
  const summary = summarizeEval(report.data, { ...options.run, createdAt: now.toISOString() })
  const dir = resolve(options.cwd, options.data)
  await mkdir(dir, { recursive: true })
  let current: DashboardIndex | undefined
  try {
    current = dashboardIndexSchema.parse(await read(join(dir, 'index.json')))
  } catch {
    current = undefined
  }
  let index: DashboardIndex
  try {
    index = appendEval(current, summary, { keep: options.keep, now })
  } catch (error) {
    return { exitCode: 1, stdout: `invalid eval run: ${(error as Error).message.split('\n')[0]}\n` }
  }
  await writeFile(join(dir, 'index.json'), `${JSON.stringify(index)}\n`)
  const kept = index.blackbox?.filter((e) => e.policy === summary.policy).length ?? 0
  return {
    exitCode: 0,
    stdout: `published eval ${summary.id} (${summary.policy}, ${kept} kept)\n`,
  }
}

export interface CollectOptions {
  cwd: string
  vitest: string[]
  playwright: string[]
  mutation: string[]
  gate?: string
  trace?: string
  impact?: string
  run: RunInfo
  out: string
}

/** `qa dashboard collect` — CI reports of one run → `<out>/snapshot.json`. */
export async function dashboardCollect(options: CollectOptions): Promise<CommandResult> {
  const { cwd } = options
  const config = await loadQaConfig(cwd)
  const json = async (path: string): Promise<unknown> =>
    JSON.parse(await readFile(resolve(cwd, path), 'utf8'))
  const notes: string[] = []
  const optional = async <T>(path: string | undefined, parse: (v: unknown) => T) => {
    if (!path) return undefined
    try {
      return parse(await json(path))
    } catch (error) {
      notes.push(`skipped ${path}: ${(error as Error).message.split('\n')[0]}`)
      return undefined
    }
  }

  const runs: TestRunResult[] = []
  for (const path of options.vitest) {
    const run = await optional(path, (v) => fromVitestJson(v, { cwd }))
    if (run) runs.push(run)
  }
  for (const path of options.playwright) {
    const run = await optional(path, (v) => fromPlaywrightJson(v, { cwd }))
    if (run) runs.push(run)
  }
  const mutation: MutationRun[] = []
  for (const path of options.mutation) {
    const run = await optional(path, (v) =>
      fromStrykerJson(v, { workspaceDir: strykerWorkspaceOf(path) }),
    )
    if (run) mutation.push(run)
  }

  const declared = await loadDeclaredReports(cwd, config.projects)
  runs.push(...declared.unit, ...declared.e2e)
  mutation.push(...declared.mutation)
  notes.push(...declared.notes)

  const { incidents } = lintIncidents({
    files: await loadIncidentFiles(config.incidentsDir, cwd),
    requirementIds: new Set(),
    tests: [],
  })

  const projects = await discoverProjects(cwd)
  const count = (globs: readonly string[]) =>
    sum(
      projects.map(
        (p) =>
          p.files.filter((f) => globs.some((g) => matchesGlob(f.slice(p.dir.length + 1), g)))
            .length,
      ),
    )

  const gate = await optional(options.gate, (v) => gateReportSchema.parse(v))
  const trace = await optional(options.trace, (v) => traceReportSchema.parse(v))
  const impact = await optional(options.impact, (v) => impactReportSchema.parse(v))
  const snapshot = buildSnapshot({
    run: options.run,
    runs,
    mutation,
    incidents,
    totals: { unitTests: count(config.impact.unitTests), specs: count(config.impact.e2eTests) },
    ...(gate ? { gate } : {}),
    ...(trace ? { trace } : {}),
    ...(impact ? { impact } : {}),
  })

  const outDir = resolve(cwd, options.out)
  await mkdir(outDir, { recursive: true })
  await writeFile(join(outDir, 'snapshot.json'), `${JSON.stringify(snapshot, null, 2)}\n`)
  const m = snapshot.metrics
  const lines = [
    `snapshot ${snapshot.run.id}: ${m.tests} tests, gate ${snapshot.gate ? (snapshot.gate.passed ? 'passed' : 'failed') : 'n/a'}`,
    ...notes,
  ]
  return { exitCode: 0, stdout: `${lines.join('\n')}\n` }
}

/**
 * `qa dashboard publish` — stores a snapshot in the data directory (a `qa-data` checkout):
 * `runs/<id>.json` + `index.json`. The snapshot may come from a pull request, so it is validated
 * before anything is written.
 */
export async function dashboardPublish(options: {
  cwd: string
  snapshot: string
  data: string
  keep: number
  /**
   * Run identity from a trusted source (the `workflow_run` event). Overrides what the snapshot
   * says, because the snapshot was written by the code of the run, which can be a pull request.
   */
  run?: Partial<Omit<RunInfo, 'createdAt'>>
  now?: Date
}): Promise<CommandResult> {
  const read = async (path: string) => JSON.parse(await readFile(path, 'utf8')) as unknown
  const raw = await read(resolve(options.cwd, options.snapshot))
  const parsed = runSnapshotSchema.safeParse(
    options.run && raw && typeof raw === 'object' && 'run' in raw
      ? { ...raw, run: { ...(raw.run as object), ...options.run } }
      : raw,
  )
  if (!parsed.success) {
    return { exitCode: 1, stdout: `invalid snapshot: ${parsed.error.issues[0]?.message ?? ''}\n` }
  }
  const snapshot = parsed.data
  const dir = resolve(options.cwd, options.data)
  const runsDir = join(dir, 'runs')
  await mkdir(runsDir, { recursive: true })

  let current: DashboardIndex | undefined
  try {
    current = dashboardIndexSchema.parse(await read(join(dir, 'index.json')))
  } catch {
    current = undefined
  }
  const { index, removed } = appendRun(current, snapshot, {
    keep: options.keep,
    now: options.now ?? new Date(),
  })

  await writeFile(join(runsDir, `${snapshot.run.id}.json`), `${JSON.stringify(snapshot)}\n`)
  await writeFile(join(dir, 'index.json'), `${JSON.stringify(index)}\n`)
  // Remove pruned runs and any file that is no longer listed.
  const listed = new Set(index.runs.map((r) => `${r.id}.json`))
  for (const name of await readdir(runsDir)) {
    if (!listed.has(name)) await rm(join(runsDir, name), { force: true })
  }
  return {
    exitCode: 0,
    stdout: `published ${snapshot.run.id} (${index.runs.length} runs kept${removed.length > 0 ? `, ${removed.length} removed` : ''})\n`,
  }
}
