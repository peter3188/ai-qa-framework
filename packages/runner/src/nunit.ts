import { parseTestRunResult, type TestCase, type TestRunResult } from '@aqf/core'
import { summarize } from './vitest.ts'
import { attr, children, first, num, parseXml, type XmlNode } from './xml.ts'

const RESULT: Record<string, TestCase['status']> = {
  Passed: 'passed',
  Warning: 'passed',
  Failed: 'failed',
  Skipped: 'skipped',
  Ignored: 'skipped',
  Inconclusive: 'pending',
}

/** `[Category("REQ-001:AC1")]` → trace tag. */
const categoriesOf = (node: XmlNode): string[] =>
  children(first(node, 'properties'), 'property')
    .filter((p) => attr(p, 'name') === 'Category')
    .map((p) => (attr(p, 'value') ?? '').trim())
    .filter(Boolean)

function collect(
  suite: XmlNode,
  path: string[],
  inherited: string[],
  defaultFilePath: string | undefined,
  out: TestCase[],
): void {
  const name = attr(suite, 'name')
  const type = attr(suite, 'type')
  // Assembly / namespace levels add noise to suite paths; fixtures and methods name the test.
  const suitePath = name && type !== 'Assembly' && type !== 'TestSuite' ? [...path, name] : path
  // Categories on a fixture apply to every test in it.
  const tags = [...inherited, ...categoriesOf(suite)]
  for (const testcase of children(suite, 'test-case')) {
    out.push({
      name: attr(testcase, 'fullname') || attr(testcase, 'name') || '(unnamed)',
      status: RESULT[attr(testcase, 'result') ?? ''] ?? 'other',
      duration: Math.max(0, Math.round(num(attr(testcase, 'duration')) * 1000)),
      ...(defaultFilePath ? { filePath: defaultFilePath } : {}),
      suite: suitePath,
      tags: [...new Set([...tags, ...categoriesOf(testcase)])],
      flaky: false,
    })
  }
  for (const nested of children(suite, 'test-suite')) {
    collect(nested, suitePath, tags, defaultFilePath, out)
  }
}

/** Converts NUnit 3 result XML (Unity Test Framework, `-testResults`) into the normalized format. */
export function fromNUnitXml(
  xml: string,
  options: { tool?: string; defaultFilePath?: string } = {},
): TestRunResult {
  const run = first(parseXml(xml), 'test-run')
  if (!run) throw new Error('not an NUnit 3 result (no <test-run>)')
  const tests: TestCase[] = []
  for (const suite of children(run, 'test-suite')) {
    collect(suite, [], [], options.defaultFilePath, tests)
  }
  return parseTestRunResult({
    results: { tool: { name: options.tool ?? 'nunit' }, summary: summarize(tests, 0, 0), tests },
  })
}
