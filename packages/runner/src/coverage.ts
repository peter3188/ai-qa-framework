import { attr, children, first, num, parseXml, type XmlNode } from './xml.ts'

/**
 * Coverage formats of other platforms, converted to lcov text so the Quality Gate's lcov
 * reader handles every platform the same way (docs/multiplatform.md §4.1).
 * `sourceRoot` is repository-relative; the produced `SF:` paths are repository-relative too.
 */
type Lines = Map<string, Map<number, number>>

function toLcov(lines: Lines): string {
  return [...lines.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([file, hits]) =>
      [
        `SF:${file}`,
        ...[...hits.entries()]
          .sort(([a], [b]) => a - b)
          .map(([line, count]) => `DA:${line},${count}`),
        'end_of_record',
      ].join('\n'),
    )
    .join('\n')
    .concat(lines.size > 0 ? '\n' : '')
}

const join = (...parts: string[]) =>
  parts
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/')

function add(lines: Lines, file: string, line: number, hits: number) {
  const map = lines.get(file) ?? new Map<number, number>()
  map.set(line, Math.max(map.get(line) ?? 0, hits))
  lines.set(file, map)
}

/**
 * JaCoCo XML (Android/JVM): `<package name="com/example/cart"><sourcefile name="Cart.kt">
 * <line nr="12" mi="0" ci="3" …/>`. A line counts as covered when any instruction ran.
 */
export function jacocoToLcov(xml: string, options: { sourceRoot: string }): string {
  const report = first(parseXml(xml), 'report')
  if (!report) throw new Error('not a JaCoCo XML report (no <report>)')
  const lines: Lines = new Map()
  const packages = [
    ...children(report, 'package'),
    ...children(report, 'group').flatMap((g) => children(g, 'package')),
  ]
  for (const pkg of packages) {
    for (const source of children(pkg, 'sourcefile')) {
      const file = join(options.sourceRoot, attr(pkg, 'name') ?? '', attr(source, 'name') ?? '')
      for (const line of children(source, 'line')) {
        const nr = num(attr(line, 'nr'))
        if (nr > 0) add(lines, file, nr, num(attr(line, 'ci')) > 0 ? 1 : 0)
      }
    }
  }
  return toLcov(lines)
}

/**
 * Cobertura XML (iOS via `xcresultparser -o cobertura`, also .NET and Python tools).
 * File names are relative to `<source>`, which is an absolute path on the machine that ran
 * the tests; `sourceRoot` replaces it so reports from a macOS runner map onto this checkout.
 */
export function coberturaToLcov(xml: string, options: { sourceRoot: string }): string {
  const coverage = first(parseXml(xml), 'coverage')
  if (!coverage) throw new Error('not a Cobertura XML report (no <coverage>)')
  const lines: Lines = new Map()
  const classes = children(first(coverage, 'packages'), 'package').flatMap((pkg: XmlNode) =>
    children(first(pkg, 'classes'), 'class'),
  )
  for (const cls of classes) {
    const file = join(options.sourceRoot, attr(cls, 'filename') ?? '')
    for (const line of children(first(cls, 'lines'), 'line')) {
      const nr = num(attr(line, 'number'))
      if (nr > 0) add(lines, file, nr, num(attr(line, 'hits')))
    }
  }
  return toLcov(lines)
}
