import { matchesGlob } from 'node:path'
import {
  flakyReportSchema,
  traceRefsOf,
  type FlakyReport,
  type QuarantineEntry,
  type TestCase,
  type TestRunResult,
} from '@aqf/core'

/** Incident regression tests are never quarantined: G3 must always see them fail. */
const isIncidentTest = (test: TestCase) => traceRefsOf(test).some((r) => r.id.startsWith('INC-'))

/** `YYYY-MM-DD` (UTC) of a date, for comparing with `until`. */
export const dayOf = (date: Date) => date.toISOString().slice(0, 10)

/** The active quarantine entry that covers this test, if any. */
export function quarantineOf(
  test: TestCase,
  entries: readonly QuarantineEntry[],
  today: string,
): QuarantineEntry | undefined {
  if (isIncidentTest(test)) return undefined
  return entries.find(
    (entry) =>
      entry.until >= today &&
      entry.name === test.name &&
      (entry.file === undefined ||
        (test.filePath !== undefined &&
          (test.filePath === entry.file || matchesGlob(test.filePath, entry.file)))),
  )
}

/** Entries whose end date has passed: the test counts again and G9 asks to fix or extend. */
export function expiredQuarantine(
  entries: readonly QuarantineEntry[],
  today: string,
): QuarantineEntry[] {
  return entries.filter((entry) => entry.until < today)
}

/**
 * Compares several runs of the same suite (nightly). A test is flaky when it both passed and
 * failed across runs, or passed only after a retry in some run.
 */
export function detectFlaky(
  runs: readonly TestRunResult[],
  options: { quarantine?: readonly QuarantineEntry[]; now?: Date } = {},
): FlakyReport {
  const now = options.now ?? new Date()
  const today = dayOf(now)
  const byTest = new Map<
    string,
    { tool: string; test: TestCase; runs: number; passed: number; failed: number; retried: number }
  >()
  for (const run of runs) {
    const tool = run.results.tool.name
    for (const test of run.results.tests) {
      const key = `${tool}\u0000${test.filePath ?? ''}\u0000${test.name}`
      const entry = byTest.get(key) ?? { tool, test, runs: 0, passed: 0, failed: 0, retried: 0 }
      entry.runs += 1
      if (test.status === 'passed') entry.passed += 1
      if (test.status === 'failed') entry.failed += 1
      if (test.flaky) entry.retried += 1
      byTest.set(key, entry)
    }
  }
  const flaky = [...byTest.values()]
    .filter((e) => (e.passed > 0 && e.failed > 0) || e.retried > 0)
    .map((e) => {
      const quarantined = quarantineOf(e.test, options.quarantine ?? [], today)
      return {
        tool: e.tool,
        name: e.test.name,
        ...(e.test.filePath ? { filePath: e.test.filePath } : {}),
        runs: e.runs,
        passed: e.passed,
        failed: e.failed,
        retried: e.retried,
        ...(quarantined ? { quarantinedUntil: quarantined.until } : {}),
      }
    })
    .sort((a, b) => b.failed - a.failed || b.retried - a.retried || a.name.localeCompare(b.name))
  return flakyReportSchema.parse({
    generatedAt: now.toISOString(),
    reports: runs.length,
    tests: byTest.size,
    flaky,
  })
}

/** Markdown for the nightly summary and issue, with a ready-to-paste quarantine entry. */
export function renderFlakyMarkdown(
  report: FlakyReport,
  options: { runUrl?: string } = {},
): string {
  const lines = [
    report.flaky.length === 0
      ? `## ✅ Flaky 테스트 없음`
      : `## ⚠️ Flaky 테스트 ${report.flaky.length}건`,
    '',
    `테스트 ${report.tests}개 · 리포트 ${report.reports}개 비교${options.runUrl ? ` · [실행 보기](${options.runUrl})` : ''}`,
  ]
  if (report.flaky.length > 0) {
    lines.push(
      '',
      '| 도구 | 테스트 | 파일 | 통과 / 실패 / 재시도 | 격리 |',
      '|---|---|---|---|---|',
      ...report.flaky.map(
        (t) =>
          `| ${t.tool} | ${cell(t.name)} | ${cell(t.filePath ?? '')} | ${t.passed} / ${t.failed} / ${t.retried} | ${t.quarantinedUntil ? `~${t.quarantinedUntil}` : '-'} |`,
      ),
      '',
      '원인을 고치기 전까지 격리하려면 `qa.config`에 추가하세요 (이슈 링크와 기한 필수, docs/qa-strategy.md §5.3):',
      '',
      '```js',
      'flaky: { quarantine: [',
      ...report.flaky
        .filter((t) => !t.quarantinedUntil)
        .slice(0, 5)
        .map(
          (t) =>
            `  { name: ${JSON.stringify(t.name)}, ${t.filePath ? `file: ${JSON.stringify(t.filePath)}, ` : ''}issue: 'https://github.com/…/issues/…', until: 'YYYY-MM-DD' },`,
        ),
      '] }',
      '```',
    )
  }
  return `${lines.join('\n')}\n`
}

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ')
