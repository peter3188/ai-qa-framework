/**
 * Trace references link tests to requirements (REQ-xxx) and incidents (INC-YYYY-NNN).
 *
 * In test titles:   `[REQ-001]`, `[REQ-001:AC2]`, `@INC-2026-001`
 * In tags:          `@REQ-001:AC2` (Vitest keeps `@`, Playwright's JSON report strips it)
 */
export interface TraceRef {
  id: string
  /** Acceptance criterion id such as `AC2`, when the reference names one. */
  criterion?: string
}

const TITLE_REF = /(?:\[|@)((?:REQ|INC)-[\w-]+?)(?::(AC\d+))?(?:\]|(?=[\s,]|$))/g
const TAG_REF = /^@?((?:REQ|INC)-[\w-]+?)(?::(AC\d+))?$/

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
  return [...refs.values()]
}

/** Parses one tag (`REQ-001`, `@REQ-001:AC2`). Returns undefined for unrelated tags. */
export function parseTraceTag(tag: string): TraceRef | undefined {
  const match = TAG_REF.exec(tag.trim())
  if (!match?.[1]) return undefined
  return toRef(match[1], match[2])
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
