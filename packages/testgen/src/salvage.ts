/**
 * Salvage: when a generated file has both passing and failing tests, keep the passing ones.
 * Failing tests are removed (never "fixed" to match the implementation) and reported for review,
 * because a failure can also mean the implementation violates the requirement.
 */

/** Index just after the string / template literal that starts at `start`. */
function skipString(code: string, start: number): number {
  const quote = code[start]
  let i = start + 1
  while (i < code.length && code[i] !== quote) i += code[i] === '\\' ? 2 : 1
  return i + 1
}

/** Index just after the `)` that closes the `(` at `open`, skipping strings and comments. */
export function matchParen(code: string, open: number): number {
  let depth = 0
  let i = open
  while (i < code.length) {
    const ch = code[i]
    const next = code[i + 1]
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(code, i)
      continue
    }
    if (ch === '/' && next === '/') {
      const end = code.indexOf('\n', i)
      i = end === -1 ? code.length : end
      continue
    }
    if (ch === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2)
      i = end === -1 ? code.length : end + 2
      continue
    }
    if (ch === '(' || ch === '{' || ch === '[') depth++
    if (ch === ')' || ch === '}' || ch === ']') {
      depth--
      if (depth === 0) return i + 1
    }
    i++
  }
  return -1
}

function readTitle(code: string, start: number): string | undefined {
  const end = skipString(code, start)
  const raw = code.slice(start + 1, end - 1)
  if (code[start] === '`' && raw.includes('${')) return undefined
  return raw.replace(/\\(.)/g, '$1')
}

/** Removes `it(...)` / `test(...)` calls whose title is in `titles`. */
export function removeTests(
  code: string,
  titles: ReadonlySet<string>,
): { code: string; removed: string[] } {
  const ranges: [number, number, string][] = []
  for (const match of code.matchAll(/\b(?:it|test)\s*\(\s*(['"`])/g)) {
    const open = code.indexOf('(', match.index)
    const titleStart = (match.index ?? 0) + match[0].length - 1
    const title = readTitle(code, titleStart)
    if (title === undefined || !titles.has(title)) continue
    let end = matchParen(code, open)
    if (end === -1) continue
    while (code[end] === ';' || code[end] === ' ' || code[end] === '\t') end++
    if (code[end] === '\n') end++
    let start = match.index ?? 0
    while (start > 0 && (code[start - 1] === ' ' || code[start - 1] === '\t')) start--
    ranges.push([start, end, title])
  }
  let result = code
  for (const [start, end] of [...ranges].sort((a, b) => b[0] - a[0])) {
    result = result.slice(0, start) + result.slice(end)
  }
  return { code: result.replace(/\n{3,}/g, '\n\n'), removed: ranges.map(([, , title]) => title) }
}

/** Passing / failing test titles from a Vitest JSON report. */
export function vitestOutcome(json: string): {
  passed: string[]
  failed: { title: string; message: string }[]
} {
  const report = JSON.parse(json) as {
    testResults?: {
      assertionResults?: { title: string; status: string; failureMessages?: string[] }[]
    }[]
  }
  const results = (report.testResults ?? []).flatMap((file) => file.assertionResults ?? [])
  return {
    passed: results.filter((r) => r.status === 'passed').map((r) => r.title),
    failed: results
      .filter((r) => r.status === 'failed')
      .map((r) => ({
        title: r.title,
        message: (r.failureMessages?.[0] ?? '').split('\n')[0] ?? '',
      })),
  }
}
