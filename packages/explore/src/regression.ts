import {
  namePatternOf,
  substitute,
  type DesignRow,
  type SpecExpectation,
  type SpecStep,
  type SpecTarget,
} from '@aqf/core'

/*
 * Track B5 (docs/blackbox-qa.md §8): a failing design row → a Playwright regression test, by
 * template and without an LLM. The test replays the row's steps with the same role + accessible
 * name locators the explorer used and asserts the row's expectations, which come from the
 * requirement's qa-checks (never from the implementation). Text expectations are checked on the
 * page's aria snapshot, like the specification oracle, so the test fails exactly when the oracle
 * did.
 */

export interface RegressionSpecMeta {
  incidentId: string
  findingId: string
  runId: string
}

const str = (text: string) => JSON.stringify(text)

/** `"/re/flags"` → `new RegExp(…)` source code; anything else → a string literal. */
function patternCode(text: string): { code: string; regex: boolean } {
  const pattern = namePatternOf(text)
  if (typeof pattern === 'string') return { code: str(pattern), regex: false }
  return { code: `new RegExp(${str(pattern.source)}, ${str(pattern.flags)})`, regex: true }
}

/** A locator expression for a spec target; url-filtered targets go through `withUrl`. */
function locatorCode(target: SpecTarget, vars: Readonly<Record<string, string>>): string {
  const options: string[] = []
  if (target.name !== undefined) {
    const name = patternCode(substitute(target.name, vars))
    options.push(`name: ${name.code}`)
    if (!name.regex) options.push('exact: true')
  }
  return `page.getByRole(${str(target.role)}${options.length ? `, { ${options.join(', ')} }` : ''})`
}

const urlCode = (target: SpecTarget, vars: Readonly<Record<string, string>>) =>
  target.url === undefined ? undefined : patternCode(`/${substitute(target.url, vars)}/`).code

/** The element a step acts on: the nth match, among links with a matching URL if asked. */
function elementCode(target: SpecTarget, vars: Readonly<Record<string, string>>): string {
  const url = urlCode(target, vars)
  const locator = locatorCode(target, vars)
  return url === undefined
    ? `${locator}.nth(${target.nth})`
    : `pick(await withUrl(${locator}, ${url}), ${target.nth})`
}

function stepCode(step: SpecStep, vars: Readonly<Record<string, string>>): string[] {
  if ('navigate' in step) return [`await page.goto(${str(substitute(step.navigate, vars))})`]
  if ('click' in step) return [`await ${elementCode(step.click, vars)}.click()`]
  if ('clickTwice' in step) {
    return [`await ${elementCode(step.clickTwice, vars)}.click({ clickCount: 2 })`]
  }
  if ('fill' in step) {
    return [
      `await ${elementCode(step.fill.target, vars)}.fill(${str(substitute(step.fill.value, vars))})`,
    ]
  }
  if ('press' in step) return [`await page.keyboard.press(${str(step.press)})`]
  if ('reload' in step) return ['await page.reload()']
  if ('waitFor' in step) {
    const { text, timeoutMs } = step.waitFor
    // Same view as the explorer: the aria snapshot, polled until the text shows.
    const { code, regex } = patternCode(substitute(text, vars))
    return [
      `await expect.poll(() => snapshot(page), { timeout: ${timeoutMs} }).${regex ? 'toMatch' : 'toContain'}(${code})`,
    ]
  }
  return ['await page.goBack()']
}

/** Expectations that read a value before the steps under test (noChange). */
const beforeName = (index: number) => `before${index}`

function readCode(
  expectation: Extract<SpecExpectation, { noChange: unknown }>,
  vars: Readonly<Record<string, string>>,
): string {
  const { target, pattern } = expectation.noChange
  if (target) return `await ${elementCode(target, vars)}.inputValue()`
  return `firstMatch(await snapshot(page), ${patternCode(substitute(pattern ?? '', vars)).code})`
}

function expectationCode(
  expectation: SpecExpectation,
  vars: Readonly<Record<string, string>>,
  index: number,
): string[] {
  const s = (text: string) => substitute(text, vars)
  if ('textVisible' in expectation || 'textHidden' in expectation) {
    const visible = 'textVisible' in expectation
    const text = patternCode(s(visible ? expectation.textVisible : expectation.textHidden))
    const matcher = text.regex ? 'toMatch' : 'toContain'
    return [
      `await expect.poll(() => snapshot(page))${visible ? '' : '.not'}.${matcher}(${text.code})`,
    ]
  }
  if ('valueEquals' in expectation) {
    const { target, value } = expectation.valueEquals
    return [`await expect(${elementCode(target, vars)}).toHaveValue(${str(s(value))})`]
  }
  if ('urlMatches' in expectation) {
    return [`await expect(page).toHaveURL(new RegExp(${str(s(expectation.urlMatches))}))`]
  }
  if ('elementState' in expectation) {
    const { target, state } = expectation.elementState
    const url = urlCode(target, vars)
    if (state === 'present' || state === 'absent') {
      const count =
        url === undefined
          ? `() => ${locatorCode(target, vars)}.count()`
          : `async () => (await withUrl(${locatorCode(target, vars)}, ${url})).length`
      return [
        `await expect.poll(${count}).${state === 'present' ? `toBeGreaterThan(${target.nth})` : `toBeLessThanOrEqual(${target.nth})`}`,
      ]
    }
    return [
      `await expect(${elementCode(target, vars)}).${state === 'enabled' ? 'toBeEnabled' : 'toBeDisabled'}()`,
    ]
  }
  if ('countEquals' in expectation) {
    const { target, line, count, min } = expectation.countEquals
    let counter: string
    if (target) {
      const url = urlCode(target, vars)
      counter =
        url === undefined
          ? `() => ${locatorCode(target, vars)}.count()`
          : `async () => (await withUrl(${locatorCode(target, vars)}, ${url})).length`
    } else {
      counter = `async () => (await snapshot(page)).split('\\n').filter((l) => new RegExp(${str(s(line ?? ''))}).test(l)).length`
    }
    return [
      count !== undefined
        ? `await expect.poll(${counter}).toBe(${count})`
        : `await expect.poll(${counter}).toBeGreaterThanOrEqual(${min ?? 0})`,
    ]
  }
  if ('noChange' in expectation) {
    return [`expect(${readCode(expectation, vars)}).toBe(${beforeName(index)})`]
  }
  if ('labeledValue' in expectation) {
    const { label, value } = expectation.labeledValue
    return [
      `await expect.poll(async () => labeledValue(await snapshot(page), ${str(label)})).toBe(${str(s(value))})`,
    ]
  }
  const { pattern, order } = expectation.ordered
  return [
    `await expect.poll(async () => isOrdered(await snapshot(page), new RegExp(${str(s(pattern))}, 'g'), ${str(order)})).toBe(true)`,
  ]
}

const HELPERS = `/** Text checks read the aria snapshot, like the specification oracle (docs/blackbox-qa.md §5.2). */
const snapshot = (page: Page) => page.locator('body').ariaSnapshot()

/** Links among \`locator\` whose href matches \`url\`. */
async function withUrl(locator: Locator, url: RegExp): Promise<Locator[]> {
  const hrefs = await locator.evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''))
  return hrefs.flatMap((href, i) => (url.test(href) ? [locator.nth(i)] : []))
}

function pick(list: Locator[], n: number): Locator {
  const element = list[n]
  if (!element) throw new Error(\`no link #\${n + 1} with a matching URL\`)
  return element
}

function firstMatch(text: string, pattern: string | RegExp): string | undefined {
  const regex =
    typeof pattern === 'string'
      ? new RegExp(pattern.replaceAll(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&'))
      : pattern
  const match = regex.exec(text)
  return match ? (match[1] ?? match[0]) : undefined
}

function lineText(raw: string): string {
  const quoted = /^(\\s*- )'((?:[^']|'')*)'(:.*)?$/.exec(raw)
  const line = quoted ? \`\${quoted[1]}\${(quoted[2] ?? '').replaceAll("''", "'")}\${quoted[3] ?? ''}\` : raw
  const name = /^\\s*- [a-z]+ "((?:[^"\\\\]|\\\\.)*)"/.exec(line)
  const colon = /^\\s*- [a-z/]+(?: "[^"]*")?(?: \\[[^\\]]*\\])*:\\s*(.*)$/.exec(line)
  const value = colon?.[1]?.trim()
  if (value) return value.replace(/^"(.*)"$/, '$1')
  return name?.[1] ?? ''
}

/** The text right after the line whose text is \`label\` (term → definition …). */
function labeledValue(text: string, label: string): string | undefined {
  const lines = text.split('\\n')
  const at = lines.findIndex((line) => lineText(line) === label)
  if (at < 0) return undefined
  for (const line of lines.slice(at + 1)) {
    const value = lineText(line)
    if (value !== '') return value
  }
  return undefined
}

function isOrdered(text: string, pattern: RegExp, order: 'asc' | 'desc'): boolean {
  const values = [...text.matchAll(pattern)].map((m) => Number((m[1] ?? m[0]).replaceAll(/[,\\s]/g, '')))
  const sorted = [...values].sort((a, b) => (order === 'asc' ? a - b : b - a))
  return values.length > 0 && values.every((v, i) => v === sorted[i])
}

/** Waits until no request has been in flight for 100 ms (client-side fetches included). */
function quietNetwork(page: Page): () => Promise<void> {
  let inFlight = 0
  let last = Date.now()
  page.on('request', () => {
    inFlight++
    last = Date.now()
  })
  const done = () => {
    inFlight = Math.max(0, inFlight - 1)
    last = Date.now()
  }
  page.on('requestfinished', done)
  page.on('requestfailed', done)
  return async () => {
    await page.waitForLoadState('networkidle').catch(() => undefined)
    const deadline = Date.now() + 5_000
    while (Date.now() < deadline && (inFlight > 0 || Date.now() - last < 100)) {
      await page.waitForTimeout(20)
    }
  }
}`

/** The regression test of one design row (all its expectations, consistency checks included). */
export function renderRegressionSpec(row: DesignRow, meta: RegressionSpecMeta): string {
  const vars = row.vars
  const body: string[] = ['const settle = quietNetwork(page)']
  const run = (steps: readonly SpecStep[]) => {
    for (const step of steps) body.push(...stepCode(step, vars), 'await settle()')
  }
  run(row.setup)
  row.expect.forEach((expectation, index) => {
    if ('noChange' in expectation) {
      body.push(`const ${beforeName(index)} = ${readCode(expectation, vars)}`)
    }
  })
  run(row.act)
  row.expect.forEach((expectation, index) =>
    body.push(...expectationCode(expectation, vars, index)),
  )
  for (const [kind, list] of [
    ['reload', row.consistency?.afterReload],
    ['back', row.consistency?.afterBack],
  ] as const) {
    if (!list || list.length === 0) continue
    body.push(
      `// Consistency: the same expectations after ${kind === 'reload' ? 'a reload' : 'going back'}`,
    )
    run([kind === 'reload' ? { reload: true } : { back: true }])
    list.forEach((expectation, index) => {
      if ('noChange' in expectation) return // no "before" for consistency checks
      body.push(...expectationCode(expectation, vars, index))
    })
  }
  const ref = `${row.requirement}:${row.ac}`
  const title = `[${ref}] ${row.title}${row.input ? ` (${row.input})` : ''}`
  return [
    `// Regression test for ${meta.incidentId}, generated by \`qa explore promote\` from finding`,
    `// ${meta.findingId} (run ${meta.runId}, design row ${row.id}). Steps and expected values come`,
    `// from the qa-checks of ${row.requirement} (${row.ac}), not from the implementation.`,
    `// Incident regression tests must not be deleted or skipped (CLAUDE.md, Quality Gate G3).`,
    `import { expect, test, type Locator, type Page } from '@playwright/test'`,
    '',
    HELPERS,
    '',
    `test(${str(title)}, { tag: [${str(`@${meta.incidentId}`)}, ${str(`@${ref}`)}] }, async ({ page }) => {`,
    ...body.map((line) => `  ${line}`),
    '})',
    '',
  ].join('\n')
}

/** `INC-2026-007` → `INC-2026-007.spec.ts`. */
export const regressionSpecFile = (incidentId: string) => `${incidentId}.spec.ts`
