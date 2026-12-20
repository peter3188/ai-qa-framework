import {
  type BlackboxEvalSummary,
  dashboardIndexSchema,
  runSnapshotSchema,
  type DashboardIndex,
  type RunSnapshot,
  type RunSummary,
} from '@aqf/core'

/**
 * Loading and selecting dashboard data. The files come from CI, and pull-request runs are
 * produced by untrusted code, so everything is validated with the core schemas first.
 */
export type Fetcher = (url: string) => Promise<unknown>

export class DataError extends Error {}

export async function loadIndex(fetcher: Fetcher, base: string): Promise<DashboardIndex | null> {
  let raw: unknown
  try {
    raw = await fetcher(`${base}data/index.json`)
  } catch (error) {
    // No data published yet (404): an empty dashboard, not an error.
    if (statusOf(error) === 404) return null
    throw new DataError(`index.json을 불러오지 못했습니다: ${messageOf(error)}`)
  }
  const parsed = dashboardIndexSchema.safeParse(raw)
  if (!parsed.success) throw new DataError('index.json 형식이 올바르지 않습니다')
  return parsed.data
}

export async function loadRun(fetcher: Fetcher, base: string, id: string): Promise<RunSnapshot> {
  let raw: unknown
  try {
    raw = await fetcher(`${base}data/runs/${encodeURIComponent(id)}.json`)
  } catch (error) {
    throw new DataError(`실행 ${id}를 불러오지 못했습니다: ${messageOf(error)}`)
  }
  const parsed = runSnapshotSchema.safeParse(raw)
  if (!parsed.success) throw new DataError(`실행 ${id}의 형식이 올바르지 않습니다`)
  return parsed.data
}

/** The run named in `?run=`, else the newest run of the default branch, else the newest. */
export function selectRun(
  index: DashboardIndex,
  requested: unknown,
  defaultBranch = 'main',
): RunSummary | undefined {
  if (typeof requested === 'string') {
    const found = index.runs.find((r) => r.id === requested)
    if (found) return found
  }
  return index.runs.find((r) => r.ref === defaultBranch && r.pr === undefined) ?? index.runs[0]
}

/** Runs of the default branch, oldest first, for trend charts (PR runs would add noise). */
export function trendRuns(index: DashboardIndex, defaultBranch = 'main', limit = 30): RunSummary[] {
  return index.runs
    .filter((r) => r.ref === defaultBranch && r.pr === undefined)
    .slice(0, limit)
    .reverse()
}

/** The run before `run` on the same branch, to show deltas. */
export function previousRun(index: DashboardIndex, run: RunSummary): RunSummary | undefined {
  const sameRef = index.runs.filter((r) => r.ref === run.ref && r.pr === run.pr)
  const at = sameRef.findIndex((r) => r.id === run.id)
  return at === -1 ? undefined : sameRef[at + 1]
}

/** Policies with a recorded black-box evaluation; the deterministic baseline first (track B6). */
export function evalPolicies(index: DashboardIndex): string[] {
  const seen = [...new Set((index.blackbox ?? []).map((e) => e.policy))]
  return seen.sort((a, b) =>
    a === 'deterministic' ? -1 : b === 'deterministic' ? 1 : a.localeCompare(b),
  )
}

/** Evaluations of one policy on the default branch, oldest first, for trend charts. */
export function evalTrend(
  index: DashboardIndex,
  policy: string,
  defaultBranch = 'main',
  limit = 30,
): BlackboxEvalSummary[] {
  return (index.blackbox ?? [])
    .filter((e) => e.policy === policy && e.ref === defaultBranch)
    .slice(0, limit)
    .reverse()
}

/** Rate 0–1 → percent with one decimal (0.8 → 80), for the percent charts and cards. */
export function ratePercent(rate: number | null): number | null {
  return rate === null ? null : Math.round(rate * 1000) / 10
}

function statusOf(error: unknown): number | undefined {
  const value = (error as { statusCode?: unknown; status?: unknown } | null) ?? {}
  const status = value.statusCode ?? value.status
  return typeof status === 'number' ? status : undefined
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
