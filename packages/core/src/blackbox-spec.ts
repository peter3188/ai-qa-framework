import { z } from 'zod'

/*
 * Machine-readable verification hints of a requirement (docs/blackbox-qa.md §4.3, §5.2, track B3).
 *
 * A REQ document may carry a fenced ```qa-checks block under "## 블랙박스 검증". The block says
 * HOW to reach the behaviour of each acceptance criterion in the browser (start page, the
 * elements to use, found by role and accessible name in the live page) and WHAT the criterion
 * expects, as deterministic checks. Expected values come from the criterion text, never from the
 * implementation (CLAUDE.md, ADR-023). Free-text AC → checks by an LLM is track B4.
 */

/** `"장바구니 담기"` is an exact accessible name; `"/^주문 #/"` is a regular expression. */
const namePattern = z.string()

export const specTargetSchema = z.object({
  role: z.string().min(1),
  name: namePattern.optional(),
  /** Only links whose URL matches this regular expression. */
  url: z.string().optional(),
  nth: z.number().int().nonnegative().default(0),
})

const press = z.enum(['Enter', 'Tab', 'Escape', 'ArrowDown', 'ArrowUp'])

/** One step of a check. String values may use `{name}` placeholders (row variables). */
export const specStepSchema = z.union([
  z.strictObject({ navigate: z.string().regex(/^\//) }),
  z.strictObject({ click: specTargetSchema }),
  /** Two clicks without waiting in between (double submit, REQ-009 AC4). */
  z.strictObject({ clickTwice: specTargetSchema }),
  z.strictObject({ fill: z.strictObject({ target: specTargetSchema, value: z.string() }) }),
  z.strictObject({ press }),
  z.strictObject({ reload: z.literal(true) }),
  z.strictObject({ back: z.literal(true) }),
  /**
   * Wait until a text (or `/regex/`) shows on the page: a timed game round, a slow job. Fails the
   * step when it does not show within `timeoutMs` (default 30 s, at most 5 min).
   */
  z.strictObject({
    waitFor: z.strictObject({
      text: z.string().min(1),
      timeoutMs: z.number().int().positive().max(300_000).default(30_000),
    }),
  }),
])

const countSpec = z
  .strictObject({
    target: specTargetSchema.optional(),
    /** Count snapshot lines matching this regular expression instead of elements. */
    line: z.string().optional(),
    count: z.number().int().nonnegative().optional(),
    min: z.number().int().nonnegative().optional(),
  })
  .refine((c) => (c.target === undefined) !== (c.line === undefined), 'target or line')
  .refine((c) => c.count !== undefined || c.min !== undefined, 'count or min')

/** A deterministic expectation on the page after the step under test (§5.2). */
export const specExpectationSchema = z.union([
  z.strictObject({ textVisible: z.string().min(1) }),
  z.strictObject({ textHidden: z.string().min(1) }),
  z.strictObject({ valueEquals: z.strictObject({ target: specTargetSchema, value: z.string() }) }),
  z.strictObject({ urlMatches: z.string().min(1) }),
  z.strictObject({
    elementState: z.strictObject({
      target: specTargetSchema,
      state: z.enum(['present', 'absent', 'enabled', 'disabled']),
    }),
  }),
  z.strictObject({ countEquals: countSpec }),
  /** The first match of `pattern` in the page text (or the target's value) did not change. */
  z.strictObject({
    noChange: z
      .strictObject({ target: specTargetSchema.optional(), pattern: z.string().optional() })
      .refine((c) => (c.target === undefined) !== (c.pattern === undefined), 'target or pattern'),
  }),
  /** The value shown next to a label (term → definition, label → text), e.g. 할인 → 3,000원. */
  z.strictObject({ labeledValue: z.strictObject({ label: z.string().min(1), value: z.string() }) }),
  /** Numbers captured by `pattern` (group 1) appear in this order. */
  z.strictObject({
    ordered: z.strictObject({ pattern: z.string().min(1), order: z.enum(['asc', 'desc']) }),
  }),
])

/** Consistency checks (§5.2): the same expectations after a reload / after going back. */
export const specConsistencySchema = z.strictObject({
  afterReload: z.array(specExpectationSchema).optional(),
  afterBack: z.array(specExpectationSchema).optional(),
})

const expectationList = z.array(specExpectationSchema).default([])

const base = {
  /** `AC2` of the requirement the block belongs to. */
  ac: z.string().regex(/^AC\d+$/),
  title: z.string().min(1),
  /** Steps before the step under test (log in, put a product in the cart …). */
  setup: z.array(specStepSchema).default([]),
}

/** One fixed case: setup → the step(s) under test → expectations. */
export const specScenarioSchema = z.strictObject({
  ...base,
  technique: z.enum([
    'equivalence-partitioning',
    'boundary-value',
    'decision-table',
    'state-transition',
    'error-guessing',
    'exploratory',
  ]),
  act: z.array(specStepSchema).min(1),
  expect: expectationList,
  consistency: specConsistencySchema.optional(),
  /**
   * The criterion does not decide this case (§5.3 spec-question). When every `acceptedIf`
   * expectation holds, the page accepted an input the requirement never allowed: ask the planner.
   */
  unspecified: z.strictObject({ acceptedIf: z.array(specExpectationSchema).min(1) }).optional(),
})

/** Equivalence classes and boundaries of one input (§4.3): rows are generated, not written. */
export const specDomainSchema = z.strictObject({
  ...base,
  technique: z.literal('boundary-value'),
  field: specTargetSchema,
  /** `integer` and `length` ranges come from the criterion; `html` reads the field's attributes. */
  domain: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('integer'), min: z.number().int(), max: z.number().int() }),
    z.strictObject({ kind: z.literal('length'), min: z.number().int(), max: z.number().int() }),
    z.strictObject({ kind: z.literal('html') }),
  ]),
  /** Steps after filling the field (click "변경" …). `{value}` is the generated input. */
  submit: z.array(specStepSchema).default([]),
  expect: z.strictObject({
    valid: expectationList,
    below: expectationList,
    above: expectationList,
    invalid: expectationList,
  }),
  consistency: z.strictObject({ valid: specConsistencySchema.optional() }).optional(),
})

/** A decision table (§4.3) reduced to all pairs of factor values. */
export const specTableSchema = z.strictObject({
  ...base,
  technique: z.literal('decision-table'),
  factors: z.record(z.string().regex(/^\w+$/), z.array(z.string()).min(1)),
  /** Steps per row; a step whose values are all empty after substitution is skipped. */
  act: z.array(specStepSchema).min(1),
  rules: z
    .array(
      z.strictObject({
        /** Factor values (all must match); `*` or a missing factor matches anything. */
        when: z.record(z.string(), z.string()),
        expect: expectationList,
      }),
    )
    .min(1),
})

export const specCheckSchema = z.union([specScenarioSchema, specDomainSchema, specTableSchema])

export const requirementChecksSchema = z.strictObject({
  version: z.literal(1),
  checks: z.array(specCheckSchema).min(1),
})

/** HTML constraints of an input, read from the live page (`BrowserDriver.constraintsOf`). */
export const fieldConstraintsSchema = z.object({
  type: z.string().optional(),
  required: z.boolean().default(false),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  minLength: z.number().int().optional(),
  maxLength: z.number().int().optional(),
  pattern: z.string().optional(),
})

export type SpecTarget = z.output<typeof specTargetSchema>
export type SpecStep = z.output<typeof specStepSchema>
export type SpecExpectation = z.output<typeof specExpectationSchema>
export type SpecConsistency = z.output<typeof specConsistencySchema>
export type SpecCheck = z.output<typeof specCheckSchema>
export type SpecScenario = z.output<typeof specScenarioSchema>
export type SpecDomain = z.output<typeof specDomainSchema>
export type SpecTable = z.output<typeof specTableSchema>
export type RequirementChecks = z.output<typeof requirementChecksSchema>
export type FieldConstraints = z.output<typeof fieldConstraintsSchema>

/** The fence of the verification hints in a REQ document. */
export const CHECKS_FENCE = 'qa-checks'

/**
 * The raw text of the ```qa-checks block of a requirement document, or undefined. Parsing the
 * YAML is the caller's job (core has no YAML dependency).
 */
export function checksBlockOf(markdown: string): string | undefined {
  const match = new RegExp(
    `^\`\`\`${CHECKS_FENCE}[ \\t]*\\r?\\n([\\s\\S]*?)^\`\`\`[ \\t]*$`,
    'm',
  ).exec(markdown)
  return match?.[1]
}

/**
 * A design row as stored in a finding (`Finding.row`), so `qa explore promote` can replay it and
 * turn it into a regression test without expanding the requirement again (track B5).
 */
export const designRowSchema = z.object({
  id: z.string().min(1),
  requirement: z.string().regex(/^REQ-\d{3,}$/),
  ac: z.string().regex(/^AC\d+$/),
  technique: z.string(),
  title: z.string(),
  input: z.string(),
  inputClass: z.string().optional(),
  setup: z.array(specStepSchema),
  act: z.array(specStepSchema),
  expect: z.array(specExpectationSchema),
  consistency: specConsistencySchema.optional(),
  unspecified: z.object({ acceptedIf: z.array(specExpectationSchema) }).optional(),
  vars: z.record(z.string(), z.string()),
})

/** One generated row of the design table: setup + steps under test + expectations. */
export interface DesignRow {
  /** `REQ-008:AC2#3` — stable within one expansion. */
  id: string
  requirement: string
  ac: string
  technique: string
  title: string
  /** Generated input value (boundary rows) and its class, for the design table. */
  input: string
  inputClass?: string | undefined
  setup: SpecStep[]
  act: SpecStep[]
  expect: SpecExpectation[]
  consistency?: SpecConsistency | undefined
  unspecified?: { acceptedIf: SpecExpectation[] } | undefined
  /** `{name}` placeholders → values. */
  vars: Record<string, string>
}

/**
 * Playwright writes an aria snapshot line as a YAML key and quotes it when the text would not be
 * plain YAML, e.g. a name with `#`: `- 'link "주문 #4"':`. Returns the line without that quoting
 * (`- link "주문 #4":`), so line parsers see one form.
 */
export function unquoteAriaLine(line: string): string {
  const quoted = /^(\s*- )'((?:[^']|'')*)'(:.*)?$/.exec(line)
  if (!quoted) return line
  return `${quoted[1]}${(quoted[2] ?? '').replaceAll("''", "'")}${quoted[3] ?? ''}`
}

/** `"/^주문 #/i"` → RegExp; anything else is an exact name. */
export function namePatternOf(name: string): RegExp | string {
  const match = /^\/(.+)\/([imsu]*)$/.exec(name)
  if (!match?.[1]) return name
  try {
    return new RegExp(match[1], match[2])
  } catch {
    return name
  }
}

/** Elements of a page that match a spec target (role, name, url filter), in document order. */
export function matchingElements<T extends { role: string; name: string; url?: string }>(
  elements: readonly T[],
  target: Pick<SpecTarget, 'role' | 'name' | 'url'>,
): T[] {
  const name = target.name === undefined ? undefined : namePatternOf(target.name)
  const url = target.url === undefined ? undefined : namePatternOf(`/${target.url}/`)
  return elements.filter(
    (e) =>
      e.role === target.role &&
      (name === undefined || (typeof name === 'string' ? e.name === name : name.test(e.name))) &&
      (url === undefined ||
        (e.url !== undefined && (typeof url === 'string' ? e.url === url : url.test(e.url)))),
  )
}

/** `{value}` placeholders → row variables (unknown names stay as they are). */
export function substitute(text: string, vars: Readonly<Record<string, string>>): string {
  return text.replaceAll(/\{(\w+)\}/g, (all, key: string) => vars[key] ?? all)
}

/** Readable form of a target: `button "변경"`, `link /^주문 #/ (url /orders/)`. */
export function describeTarget(target: Pick<SpecTarget, 'role' | 'name' | 'url' | 'nth'>): string {
  const name = target.name === undefined ? '' : ` "${target.name}"`
  const url = target.url === undefined ? '' : ` (url ${target.url})`
  const nth = target.nth ? ` #${target.nth + 1}` : ''
  return `${target.role}${name}${url}${nth}`
}
