import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  baselineLineCoverage,
  dashboardIndexSchema,
  findingSchema,
  impactReportSchema,
  traceReportSchema,
  type Finding,
  type GitClient,
  type MutationRun,
  type TestRunResult,
} from '@aqf/core'
import {
  evaluateGate,
  mergeCoverage,
  parseLcov,
  parseUnifiedDiff,
  renderGateMarkdown,
  workspaceOf,
  type FileDiff,
} from '@aqf/gate'
import { createGitClient } from '@aqf/impact'
import { loadIncidentFiles } from '@aqf/incidents'
import {
  fromPlaywrightJson,
  fromStrykerJson,
  fromVitestJson,
  strykerWorkspaceOf,
} from '@aqf/runner'
import { loadQaConfig } from '../config.ts'
import { loadDeclaredReports, projectTestGlobs } from '../reports.ts'
import type { CommandResult } from './req-lint.ts'

export interface GateOptions {
  cwd: string
  vitest: string[]
  playwright: string[]
  lcov: string[]
  /** Stryker JSON reports (`<workspace>/reports/mutation/mutation.json`). */
  mutation?: string[]
  /**
   * `qa explore` findings.json files (track B6, G11·G12). From exploration runs outside the PR,
   * e.g. a nightly run against a test environment: the gate never drives a browser.
   */
  explore?: string[]
  trace?: string
  impact?: string
  /** QA dashboard `index.json` (qa-data branch): G6 compares with the newest base-branch run. */
  baseline?: string
  /** `toJSON(needs)` from GitHub Actions, or a plain `{ job: result }` object. */
  jobs?: string
  base?: string
  head: string
  out: string
  summary?: string
  runUrl?: string
  git?: GitClient
  now?: Date
}

/** `{ unit: { result: 'success' } }` or `{ unit: 'success' }` → `{ unit: 'success' }` */
export function parseJobs(json: string | undefined): Record<string, string> {
  if (!json) return {}
  const parsed = JSON.parse(json) as Record<string, string | { result?: string }>
  return Object.fromEntries(
    Object.entries(parsed).map(([name, value]) => [
      name,
      typeof value === 'string' ? value : (value.result ?? 'unknown'),
    ]),
  )
}

const NO_BASE = /^0+$/

/** `qa gate` — evaluates the Quality Gate and writes gate.json / comment.md. */
export async function gate(options: GateOptions): Promise<CommandResult> {
  const { cwd } = options
  const config = await loadQaConfig(cwd)
  const text = (path: string) => readFile(resolve(cwd, path), 'utf8')
  const json = async (path: string): Promise<unknown> => JSON.parse(await text(path))

  const runs: TestRunResult[] = []
  for (const path of options.vitest) runs.push(fromVitestJson(await json(path), { cwd }))
  for (const path of options.playwright) runs.push(fromPlaywrightJson(await json(path), { cwd }))
  // Android, iOS, Unity … projects declared in qa.config (docs/multiplatform.md §4.2).
  const declared = await loadDeclaredReports(cwd, config.projects)
  runs.push(...declared.unit, ...declared.e2e)

  const lcovReports = [
    ...(await Promise.all(
      options.lcov.map(async (path) => ({
        text: await text(path),
        workspaceDir: workspaceOf(path),
      })),
    )),
    ...declared.lcov,
  ]
  const coverage =
    lcovReports.length === 0
      ? undefined
      : mergeCoverage(
          lcovReports.map((report) =>
            parseLcov(report.text, { repoRoot: cwd, workspaceDir: report.workspaceDir }),
          ),
        )
  const coverageWorkspaces = [...options.lcov.map(workspaceOf), ...declared.coverageDirs]

  const mutation: MutationRun[] = [...declared.mutation]
  for (const path of options.mutation ?? []) {
    mutation.push(fromStrykerJson(await json(path), { workspaceDir: strykerWorkspaceOf(path) }))
  }

  let diff: FileDiff[] | undefined
  const notes: string[] = [...declared.notes]
  if (options.base && !NO_BASE.test(options.base)) {
    try {
      const git = options.git ?? createGitClient(cwd)
      diff = parseUnifiedDiff(await git.unifiedDiff(options.base, options.head))
    } catch (error) {
      notes.push(`git diff 실패, 변경 기반 규칙 건너뜀: ${(error as Error).message.split('\n')[0]}`)
    }
  }

  const optional = async <T>(path: string | undefined, parse: (v: unknown) => T, label: string) => {
    if (!path) return undefined
    try {
      return parse(await json(path))
    } catch {
      notes.push(`${label}(${path})를 읽지 못해 관련 규칙 건너뜀`)
      return undefined
    }
  }
  const trace = await optional(options.trace, (v) => traceReportSchema.parse(v), '추적성 리포트')
  const impact = await optional(
    options.impact,
    (v) => impactReportSchema.parse(v),
    '영향 분석 리포트',
  )

  const history = await optional(
    options.baseline,
    (v) => dashboardIndexSchema.parse(v),
    '기준선(qa-data index.json)',
  )
  const baseline = history ? baselineLineCoverage(history, config.baseBranch) : undefined
  if (history && baseline === undefined) {
    notes.push(`기준선에 ${config.baseBranch} 브랜치의 커버리지 기록이 없어 G6 비교를 건너뜀`)
  }

  // G11·G12: findings of the given exploration runs; ids mentioned in incident documents count as
  // promoted (`qa explore promote` writes the finding id into the incident draft).
  let explore: { findings: Finding[]; promoted: Set<string> } | undefined
  if ((options.explore ?? []).length > 0) {
    const findings: Finding[] = []
    for (const path of options.explore ?? []) {
      const list = await optional(path, (v) => findingSchema.array().parse(v), '탐색 결과')
      if (list) findings.push(...list)
    }
    const incidents = await loadIncidentFiles(config.incidentsDir, cwd)
    const promoted = new Set(incidents.flatMap((f) => f.content.match(/F-[\w-]+-\d+/g) ?? []))
    explore = { findings: [...new Map(findings.map((f) => [f.id, f])).values()], promoted }
  }

  const report = evaluateGate(
    {
      thresholds: config.gate,
      // Declared projects' test globs (Kotlin, Swift, C# tests) are test files too.
      impactConfig: {
        ...config.impact,
        unitTests: [...config.impact.unitTests, ...projectTestGlobs(config.projects)],
      },
      traceTestFiles: config.trace.testFiles,
      quarantine: config.flaky.quarantine,
      jobs: parseJobs(options.jobs),
      runs,
      ...(coverage ? { coverage, coverageWorkspaces } : {}),
      ...(diff ? { diff } : {}),
      ...(mutation.length > 0 ? { mutation } : {}),
      ...(trace ? { trace } : {}),
      ...(impact ? { impact } : {}),
      ...(baseline !== undefined ? { baselineLineCoverage: baseline } : {}),
      ...(explore ? { explore } : {}),
    },
    options.now,
  )

  const markdown =
    renderGateMarkdown(report, options.runUrl ? { runUrl: options.runUrl } : {}) +
    notes.map((n) => `\n> ${n}\n`).join('')
  const outDir = resolve(cwd, options.out)
  await mkdir(outDir, { recursive: true })
  await writeFile(join(outDir, 'gate.json'), `${JSON.stringify(report, null, 2)}\n`)
  await writeFile(join(outDir, 'comment.md'), markdown)
  if (options.summary) await appendFile(options.summary, markdown)

  return { exitCode: report.passed ? 0 : 1, stdout: markdown }
}
