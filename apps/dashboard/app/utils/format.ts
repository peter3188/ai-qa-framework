/** Display helpers. Pure, so unit and mutation tests cover them. */

export const EMPTY = '—'

/** 87.54 → "87.5%", null → "—". */
export function formatPercent(value: number | null | undefined): string {
  return value === null || value === undefined ? EMPTY : `${value.toFixed(1)}%`
}

export type Trend = 'up' | 'down' | 'flat'

/**
 * Change against the previous run in percentage points.
 * `higherIsBetter` decides whether a rise is good (coverage) or bad (failed tests).
 */
export function compareMetric(
  current: number | null | undefined,
  previous: number | null | undefined,
  options: { unit?: '%p' | ''; higherIsBetter?: boolean } = {},
): { text: string; trend: Trend; good: boolean | null } | null {
  if (current === null || current === undefined || previous === null || previous === undefined) {
    return null
  }
  const diff = Math.round((current - previous) * 10) / 10
  const unit = options.unit ?? '%p'
  if (diff === 0) return { text: `±0${unit}`, trend: 'flat', good: null }
  const higherIsBetter = options.higherIsBetter ?? true
  return {
    text: `${diff > 0 ? '+' : ''}${diff}${unit}`,
    trend: diff > 0 ? 'up' : 'down',
    good: diff > 0 === higherIsBetter,
  }
}

const dateTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** ISO time → "12.13 09:05" in KST (the team's time zone), "—" when invalid. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return EMPTY
  const parts = Object.fromEntries(dateTime.formatToParts(date).map((p) => [p.type, p.value]))
  return `${parts.month}.${parts.day} ${parts.hour}:${parts.minute}`
}

export type Goal = 'met' | 'missed'

/** Target state for a metric card; undefined when there is nothing to judge. */
export function goal(ok: boolean | null): Goal | undefined {
  if (ok === null) return undefined
  return ok ? 'met' : 'missed'
}

/** `value ≥ min`, or nothing to judge when the value is missing. */
export function atLeast(value: number | null, min: number): Goal | undefined {
  return goal(value === null ? null : value >= min)
}

export const shortSha = (sha: string) => sha.slice(0, 7)

/** "main", "PR #12" … for a run. */
export function runLabel(run: { ref: string; pr?: number | undefined; event: string }): string {
  if (run.pr !== undefined) return `PR #${run.pr}`
  if (run.event === 'schedule') return `${run.ref} (nightly)`
  return run.ref
}

/** Wall time of an evaluation: 5_978_000 ms → "99분", under a minute → "1분 미만". */
export function formatMinutes(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  return minutes < 1 ? '1분 미만' : `${minutes.toLocaleString('ko-KR')}분`
}

/** Display name of a black-box exploration policy (track B4). */
export function policyLabel(policy: string): string {
  if (policy === 'deterministic') return '결정적 정책 (LLM 없음)'
  if (policy === 'llm') return 'LLM 정책 (로컬 모델)'
  return policy
}
