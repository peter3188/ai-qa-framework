/**
 * Trace references link tests to requirements (REQ-xxx) and incidents (INC-YYYY-NNN).
 *
 * In test titles:   `[REQ-001]`, `[REQ-001:AC2]`, `@INC-2026-001`
 * In tags:          `@REQ-001:AC2` (Vitest keeps `@`, Playwright's JSON report strips it)
 * Identifier form:  `REQ_001_AC2`, `INC_2026_001` for languages whose test names must be
 *                   identifiers (XCTest methods, Kotlin, C#; docs/multiplatform.md §5)
 */
/**
 * Whether a test file is inside the trace scope (`trace.testFiles`). Globs skip dot folders, but
 * test tools keep tests in them (Maestro's `.maestro/`), so the path is also tried without the dots.
 * `matches` is `path.matchesGlob` (core stays free of Node APIs; the dashboard bundles it).
 */
export function inTraceScope(
  path: string,
  globs: readonly string[],
  matches: (path: string, glob: string) => boolean,
): boolean {
  const undotted = path.replaceAll(/(^|\/)\./g, '$1')
  return globs.some((glob) => matches(path, glob) || matches(undotted, glob))
}

export interface TraceRef {
  id: string
  /** Acceptance criterion id such as `AC2`, when the reference names one. */
  criterion?: string
}

const TITLE_REF = /(?:\[|@)((?:REQ|INC)-[\w-]+?)(?::(AC\d+))?(?:\]|(?=[\s,]|$))/g
const TAG_REF = /^@?((?:REQ|INC)-[\w-]+?)(?::(AC\d+))?$/
// Not preceded or followed by a letter or digit (`_` separates words in identifiers):
// `test_REQ_001_AC1_rejects` matches, `PREREQ_001` and `REQ_001x` do not.
const IDENT_REF =
  /(?<![A-Za-z0-9])(?:REQ_(\d{3,})(?:_(AC\d+))?|INC_(\d{4})_(\d{3,}))(?![A-Za-z0-9])/g

function toRef(id: string, criterion: string | undefined): TraceRef {
  return criterion ? { id, criterion } : { id }
}

function refKey(ref: TraceRef): string {
  return ref.criterion ? `${ref.id}:${ref.criterion}` : ref.id
}

/** References found in a test title, in order of appearance, without duplicates. */
export function extractTraceRefs(title: string): TraceRef[] {
  const refs = new Map<string, TraceRef>()
  for (const match of title.matchAll(TITLE_REF)) {
    const [, id, criterion] = match
    if (!id) continue
    const ref = toRef(id, criterion)
    refs.set(refKey(ref), ref)
  }
  for (const match of title.matchAll(IDENT_REF)) {
    const [, req, criterion, year, number] = match
    const ref = req ? toRef(`REQ-${req}`, criterion) : toRef(`INC-${year}-${number}`, undefined)
    refs.set(refKey(ref), ref)
  }
  return [...refs.values()]
}

/** Parses one tag (`REQ-001`, `@REQ-001:AC2`). Returns undefined for unrelated tags. */
export function parseTraceTag(tag: string): TraceRef | undefined {
  const trimmed = tag.trim()
  const match = TAG_REF.exec(trimmed)
  if (match?.[1]) return toRef(match[1], match[2])
  // NUnit categories / Maestro tags may use the identifier form too.
  const [ident] = extractTraceRefs(trimmed)
  return ident && trimmed.replace(/^@/, '').match(/^(REQ|INC)_/) ? ident : undefined
}

/** All references of a test: from its title and its tags, without duplicates. */
export function traceRefsOf(test: { name: string; tags?: readonly string[] }): TraceRef[] {
  const refs = new Map<string, TraceRef>()
  for (const ref of extractTraceRefs(test.name)) refs.set(refKey(ref), ref)
  for (const tag of test.tags ?? []) {
    const ref = parseTraceTag(tag)
    if (ref) refs.set(refKey(ref), ref)
  }
  return [...refs.values()]
}

/** Requirement / incident ids referenced by a title (criteria dropped). */
export function extractTraceIds(title: string): string[] {
  return [...new Set(extractTraceRefs(title).map((ref) => ref.id))]
}
