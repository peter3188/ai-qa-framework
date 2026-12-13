import { parseTestRunResult, type TestCase, type TestRunResult } from '@aqf/core'
import { summarize } from './vitest.ts'
import { attr, children, first, has, num, parseXml, type XmlNode } from './xml.ts'

export interface JUnitOptions {
  /** Tool name shown in reports (`gradle`, `maestro`, `xcode`, `jest`). Default `junit`. */
  tool?: string
  /**
   * Repository-relative test file for test cases whose report has no `file` attribute,
   * so traceability can tell which project a test belongs to.
   */
  defaultFilePath?: string
}

/** `tag`/`tags`/`Category` properties (comma separated) become trace tags. */
function tagsOf(testcase: XmlNode): string[] {
  return children(first(testcase, 'properties'), 'property')
    .filter((p) => ['tag', 'tags', 'category', 'Category'].includes(attr(p, 'name') ?? ''))
    .flatMap((p) => (attr(p, 'value') ?? '').split(','))
    .map((t) => t.trim())
    .filter(Boolean)
}

function statusOf(testcase: XmlNode): TestCase['status'] {
  if (has(testcase, 'failure') || has(testcase, 'error')) return 'failed'
  if (has(testcase, 'skipped')) return 'skipped'
  return 'passed'
}

function collect(suite: XmlNode, path: string[], options: JUnitOptions, out: TestCase[]): void {
  const name = attr(suite, 'name')
  const suitePath = name ? [...path, name] : path
  for (const testcase of children(suite, 'testcase')) {
    const status = statusOf(testcase)
    // Surefire/Gradle reruns: passed in the end, but failed before.
    const reran = has(testcase, 'flakyFailure') || has(testcase, 'flakyError')
    const filePath = attr(testcase, 'file') ?? options.defaultFilePath
    out.push({
      name: attr(testcase, 'name') || attr(testcase, 'classname') || '(unnamed)',
      status,
      duration: Math.max(0, Math.round(num(attr(testcase, 'time')) * 1000)),
      ...(filePath ? { filePath } : {}),
      suite: attr(testcase, 'classname') ? [attr(testcase, 'classname') as string] : suitePath,
      tags: tagsOf(testcase),
      flaky: reran && status === 'passed',
    })
  }
  for (const nested of children(suite, 'testsuite')) collect(nested, suitePath, options, out)
}

/** Converts JUnit XML (Gradle, Maestro, xcresultparser, jest-junit …) into the normalized format. */
export function fromJUnitXml(xml: string, options: JUnitOptions = {}): TestRunResult {
  const doc = parseXml(xml)
  const roots = [
    ...children(doc, 'testsuites'),
    ...children(doc, 'testsuite').map((s) => ({ testsuite: [s] })),
  ]
  if (roots.length === 0) throw new Error('not a JUnit XML report (no <testsuites> or <testsuite>)')
  const tests: TestCase[] = []
  for (const root of roots) {
    for (const suite of children(root, 'testsuite')) collect(suite, [], options, tests)
  }
  return parseTestRunResult({
    results: { tool: { name: options.tool ?? 'junit' }, summary: summarize(tests, 0, 0), tests },
  })
}
