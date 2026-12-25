import { z } from 'zod'
import { designRowSchema, specStepSchema, type FieldConstraints } from './blackbox-spec.ts'

/*
 * Autonomous Black-box QA (docs/blackbox-qa.md, track B). Schemas, interfaces and the safety rules
 * every driver must apply (§9). No Node APIs here: the dashboard bundles @aqf/core.
 */

// ---------------------------------------------------------------- configuration (qa.config)

/** Environment variable name that holds a secret (never the value itself). */
const envName = z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'must be an environment variable name')

export const testAccountSchema = z.object({
  role: z.string().min(1),
  /** Names of the environment variables with the user name and password. */
  user: envName,
  password: envName,
})

/** `POST /api/login`, `PUT /api/cart/*` — `*` matches any characters within the path. */
const mutationRule = z
  .string()
  .regex(/^(POST|PUT|PATCH|DELETE) \/\S*$/, 'must look like "POST /api/login"')

/**
 * Log-in before exploring and before every replay (docs/blackbox-qa.md §3.2): steps in the
 * `qa-checks` step language (§4.3.1). A fill value of exactly `{user}` or `{password}` becomes the
 * account's secret, read from its environment variable at run time — never written to the config,
 * the journal or a report.
 */
export const blackboxLoginSchema = z.strictObject({
  /** `role` of one of the environment's `accounts`. */
  account: z.string().min(1),
  steps: z.array(specStepSchema).min(1),
  /** Text (or `/regex/`) the page shows once logged in; checked after the steps when set. */
  successText: z.string().min(1).optional(),
})

export const blackboxEnvironmentSchema = z.object({
  /** Referenced by `qa explore run --env <name>`. */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'must be a lowercase slug, e.g. local-sample'),
  baseUrl: z.url({ protocol: /^https?$/ }),
  /** `host[:port]` the browser may talk to. Default: the host of `baseUrl`. */
  allowedHosts: z.array(z.string().min(1)).default([]),
  /** `read-only` blocks every POST/PUT/PATCH/DELETE except `allowMutations`. */
  dataPolicy: z.enum(['read-only', 'mutable']).default('read-only'),
  allowMutations: z.array(mutationRule).default([]),
  /** Shell command that resets the test data before and after a run. */
  resetCommand: z.string().min(1).optional(),
  /** A production environment is never explored (there is no override). */
  production: z.boolean().default(false),
  accounts: z.array(testAccountSchema).default([]),
  login: blackboxLoginSchema.optional(),
  /**
   * Where `qa explore promote` writes regression specs for this environment, e.g. the e2e folder
   * of a repo-internal target. Default: `blackbox.regressionDir`.
   */
  regressionDir: z.string().min(1).optional(),
})

/** Budgets of one exploration run (docs/blackbox-qa.md §4.5). */
export const blackboxBudgetsSchema = z.object({
  maxSteps: z.number().int().positive().default(200),
  maxLlmCalls: z.number().int().nonnegative().default(100),
  maxTokens: z.number().int().nonnegative().default(400_000),
  maxWallMinutes: z.number().positive().default(30),
  maxRepeatPerSignature: z.number().int().positive().default(1),
  /** Stop after this many steps without a new state or a new verdict. */
  noProgressLimit: z.number().int().positive().default(25),
  maxReplayAttempts: z.number().int().positive().default(3),
})

/**
 * The local model of the LLM policy and the judgment oracle (track B4, docs/blackbox-qa.md §14.1:
 * local only). Runtime and URL come from `testgen` (same Ollama server); the model differs —
 * choosing among a few candidates needs a small, fast model, not a code model.
 */
export const blackboxLlmSchema = z.object({
  /**
   * `testgen`: the local runtime of `testgen` (Ollama, ADR-016) — the default. `claude-cli` /
   * `codex-cli`: a personal Claude Code or Codex subscription through its CLI, on your own
   * machine only (docs/blackbox-qa.md §14.1: page content leaves the machine; check the service's
   * terms before any automated or CI use). `--model claude-cli[:model]` picks one per run.
   */
  provider: z.enum(['testgen', 'claude-cli', 'codex-cli']).default('testgen'),
  /** Model passed to the CLI (`--model`); unset = the CLI's own default. `model` is Ollama's. */
  cliModel: z.string().min(1).optional(),
  model: z.string().min(1).default('qwen3.5:2b'),
  temperature: z.number().min(0).max(2).default(0),
  contextLength: z.number().int().positive().default(8192),
  /** Per call. A 2B model on a 4-core CPU answers a ~2k-token prompt in ~10–30 s. */
  timeoutMs: z.number().int().positive().default(120_000),
  /** Reasoning models: skip the hidden reasoning (much faster). */
  think: z.boolean().default(false),
  /**
   * When the LLM chooses: on every new state, and on every n-th step besides. Other steps use the
   * deterministic order — a CPU model cannot afford a call per step within the wall-time budget.
   */
  consultEvery: z.number().int().positive().default(4),
  /** Candidates shown to the model (the rest are not offered). */
  maxCandidates: z.number().int().positive().default(24),
})

export const blackboxConfigSchema = z.object({
  environments: z
    .array(blackboxEnvironmentSchema)
    .default([])
    .refine(
      (list) => new Set(list.map((e) => e.name)).size === list.length,
      'environment names must be unique',
    ),
  /** Hosts that are never explored, whatever an environment says. `*` matches any characters. */
  denyHostPatterns: z.array(z.string().min(1)).default(['*.prod.*', 'prod.*', 'www.*']),
  budgets: blackboxBudgetsSchema.default(() => blackboxBudgetsSchema.parse({})),
  /** Where promoted regression specs are written (§8). */
  regressionDir: z.string().min(1).default('e2e/blackbox'),
  /** Where runs are stored: `<runsDir>/<run-id>/`. */
  runsDir: z.string().min(1).default('.qa/explore'),
  llm: blackboxLlmSchema.default(() => blackboxLlmSchema.parse({})),
})

export type TestAccount = z.output<typeof testAccountSchema>
export type BlackboxLogin = z.output<typeof blackboxLoginSchema>
export type BlackboxEnvironment = z.output<typeof blackboxEnvironmentSchema>
export type BlackboxBudgets = z.output<typeof blackboxBudgetsSchema>
export type BlackboxConfig = z.output<typeof blackboxConfigSchema>
export type BlackboxLlm = z.output<typeof blackboxLlmSchema>

// ---------------------------------------------------------------- safety (§9)

/** `host[:port]` of a URL, lower-case; `null` when it is not an absolute http(s) URL. */
export function hostOf(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed.host.toLowerCase()
      : null
  } catch {
    return null
  }
}

function wildcard(pattern: string): RegExp {
  const escaped = pattern
    .toLowerCase()
    .split('*')
    .map((part) => part.replaceAll(/[.+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(`^${escaped.join('.*')}$`)
}

/** Whether `host` (with or without port) matches a `*` pattern. */
export function hostMatches(host: string, pattern: string): boolean {
  const re = wildcard(pattern)
  const name = host.toLowerCase().replace(/:\d+$/, '')
  return re.test(host.toLowerCase()) || re.test(name)
}

/** The environment with its defaults resolved: `allowedHosts` always contains the base host. */
export interface ResolvedEnvironment extends BlackboxEnvironment {
  allowedHosts: string[]
}

export type SafetyCheck =
  { ok: true; environment: ResolvedEnvironment } | { ok: false; reasons: string[] }

/**
 * Decides whether an environment may be explored at all. A refusal lists every reason; there is
 * deliberately no way to override it (docs/blackbox-qa.md §9.1, CLAUDE.md §7).
 */
export function checkEnvironment(
  environment: BlackboxEnvironment,
  config: Pick<BlackboxConfig, 'denyHostPatterns'>,
): SafetyCheck {
  const reasons: string[] = []
  const base = hostOf(environment.baseUrl)
  if (environment.production)
    reasons.push(`${environment.name}: production 환경은 탐색하지 않습니다`)
  if (base === null) {
    reasons.push(`${environment.name}: baseUrl이 http(s) URL이 아닙니다`)
  } else {
    const url = new URL(environment.baseUrl)
    if (url.username || url.password) {
      reasons.push(`${environment.name}: baseUrl에 계정 정보를 넣을 수 없습니다 (accounts 사용)`)
    }
  }
  if (
    environment.login &&
    !environment.accounts.some((a) => a.role === environment.login?.account)
  ) {
    reasons.push(
      `${environment.name}: login.account "${environment.login.account}"이(가) accounts에 없습니다`,
    )
  }
  const allowedHosts = [
    ...new Set([...(base ? [base] : []), ...environment.allowedHosts.map((h) => h.toLowerCase())]),
  ]
  for (const host of allowedHosts) {
    const pattern = config.denyHostPatterns.find((p) => hostMatches(host, p))
    if (pattern)
      reasons.push(`${environment.name}: ${host} 은(는) 거부 목록(${pattern})에 있습니다`)
  }
  return reasons.length > 0
    ? { ok: false, reasons }
    : { ok: true, environment: { ...environment, allowedHosts } }
}

/** Whether the browser may be on this URL (navigation or redirect target). */
export function isHostAllowed(environment: ResolvedEnvironment, url: string): boolean {
  const host = hostOf(url)
  return host !== null && environment.allowedHosts.includes(host)
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
/** Resource types that may be fetched from other hosts (CDN fonts, images …), read-only. */
const STATIC_TYPES = new Set(['image', 'font', 'stylesheet', 'script', 'media'])

export interface RequestInfo {
  method: string
  url: string
  /** Playwright `request.resourceType()`: document, xhr, fetch, image, script … */
  resourceType: string
}

export type RequestDecision = { allow: true } | { allow: false; reason: string }

function mutationAllowed(rules: readonly string[], method: string, path: string): boolean {
  return rules.some((rule) => {
    const [ruleMethod, rulePath = ''] = rule.split(' ')
    return ruleMethod === method && wildcard(rulePath).test(path.toLowerCase())
  })
}

/** The network guard every driver applies to every request (docs/blackbox-qa.md §9.2). */
export function decideRequest(
  environment: ResolvedEnvironment,
  request: RequestInfo,
): RequestDecision {
  const method = request.method.toUpperCase()
  if (!/^https?:/i.test(request.url)) {
    // data:, blob: and about: URLs never leave the browser.
    return { allow: true }
  }
  if (!isHostAllowed(environment, request.url)) {
    return (method === 'GET' || method === 'HEAD') && STATIC_TYPES.has(request.resourceType)
      ? { allow: true }
      : { allow: false, reason: `허용 목록 밖 호스트: ${hostOf(request.url) ?? request.url}` }
  }
  if (environment.dataPolicy === 'read-only' && MUTATING.has(method)) {
    const path = new URL(request.url).pathname
    return mutationAllowed(environment.allowMutations, method, path)
      ? { allow: true }
      : { allow: false, reason: `읽기 전용 환경의 변경 요청: ${method} ${path}` }
  }
  return { allow: true }
}

const RISKY =
  /(pay|purchase|checkout|order|delete|remove|withdraw|unsubscribe|send|submit payment|결제|구매|주문|삭제|탈퇴|해지|송금|전송|발송)/i

/** Actions whose name suggests an irreversible change; only explored when a charter allows it. */
export function isRiskyActionName(name: string): boolean {
  return RISKY.test(name)
}

// ---------------------------------------------------------------- observation and actions

/** An interactive element of the accessibility snapshot. `ref` is stable within one observation. */
export const pageElementSchema = z.object({
  ref: z.string().min(1),
  role: z.string().min(1),
  name: z.string(),
  disabled: z.boolean().default(false),
  /** Current value of inputs (masked for password fields). */
  value: z.string().optional(),
  /** Link target as written in the page (`/cart`, `https://…`), so foreign links can be skipped. */
  url: z.string().optional(),
})

export const browserEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('response'),
    method: z.string(),
    url: z.string(),
    status: z.number().int(),
    resourceType: z.string(),
  }),
  z.object({ kind: z.literal('blocked'), method: z.string(), url: z.string(), reason: z.string() }),
  z.object({ kind: z.literal('console'), level: z.enum(['error', 'warning']), text: z.string() }),
  z.object({ kind: z.literal('page-error'), message: z.string() }),
  z.object({ kind: z.literal('dialog'), type: z.string(), message: z.string() }),
  z.object({ kind: z.literal('navigation'), url: z.string() }),
])

export const observationSchema = z.object({
  url: z.string(),
  title: z.string(),
  /** Playwright aria snapshot (YAML text) of the page. */
  snapshot: z.string(),
  elements: z.array(pageElementSchema),
  /** Events since the previous observation. */
  events: z.array(browserEventSchema).default([]),
  /** Repository-relative path inside the run folder, when one was taken. */
  screenshot: z.string().optional(),
})

/** A literal, or a reference to an environment variable whose value is typed but never stored. */
export const inputValueSchema = z.union([z.string(), z.strictObject({ secret: envName })])

export const browserActionSchema = z.discriminatedUnion('kind', [
  /** Relative to the environment's baseUrl; absolute URLs are not accepted. */
  z.object({ kind: z.literal('navigate'), path: z.string().regex(/^\/(?!\/)/) }),
  z.object({
    kind: z.literal('click'),
    ref: z.string().min(1),
    /** 2 = a double click: two click events without waiting (double submit). */
    count: z.number().int().min(1).max(2).optional(),
  }),
  z.object({ kind: z.literal('hover'), ref: z.string().min(1) }),
  z.object({ kind: z.literal('fill'), ref: z.string().min(1), value: inputValueSchema }),
  z.object({ kind: z.literal('select'), ref: z.string().min(1), option: z.string() }),
  z.object({
    kind: z.literal('press'),
    key: z.enum(['Enter', 'Tab', 'Escape', 'ArrowDown', 'ArrowUp']),
  }),
  z.object({ kind: z.literal('back') }),
  z.object({ kind: z.literal('reload') }),
  z.object({ kind: z.literal('wait'), for: z.enum(['network-idle', 'dialog']) }),
  /** Wait until `text` (plain, or `/regex/`) is in the page's aria snapshot, up to `timeoutMs`. */
  z.object({
    kind: z.literal('waitFor'),
    text: z.string().min(1),
    timeoutMs: z.number().int().positive().max(300_000),
  }),
])

/** How an action is stored for replay: the element as role + accessible name, not a ref. */
export const locatorSchema = z.object({
  role: z.string().min(1),
  name: z.string(),
  nth: z.number().int().nonnegative().default(0),
})

export const actionOutcomeSchema = z.object({
  ok: z.boolean(),
  durationMs: z.number().nonnegative(),
  error: z.string().optional(),
  /** Set when the driver stopped the run (left the allowed hosts, …). */
  stop: z.string().optional(),
  /**
   * For a failed element action: how many elements matched the target's locator and whether it was
   * visible. `matches: 0` means the element was gone when the action ran (a stale observation).
   */
  target: z.object({ matches: z.number().int().nonnegative(), visible: z.boolean() }).optional(),
})

export type PageElement = z.output<typeof pageElementSchema>
export type BrowserEvent = z.output<typeof browserEventSchema>
export type Observation = z.output<typeof observationSchema>
export type InputValue = z.output<typeof inputValueSchema>
export type BrowserAction = z.output<typeof browserActionSchema>
export type Locator = z.output<typeof locatorSchema>
export type ActionOutcome = z.output<typeof actionOutcomeSchema>

/** Browser behind an interface (CLAUDE.md §5; docs/blackbox-qa.md §6.2, ADR-022). */
export interface BrowserDriver {
  readonly name: string
  open(environment: ResolvedEnvironment): Promise<void>
  observe(options?: { screenshot?: string }): Promise<Observation>
  act(action: BrowserAction): Promise<ActionOutcome>
  /** The replayable form of an element ref of the latest observation. */
  locatorOf(ref: string): Locator | undefined
  /** HTML constraints (type, min/max, length, pattern, required) of an input (track B3). */
  constraintsOf?(ref: string): Promise<FieldConstraints | undefined>
  startTrace(): Promise<void>
  /**
   * Writes the trace and returns its path, or `null` when it was discarded: traces record typed
   * text, so a run that typed a secret keeps no trace (docs/blackbox-qa.md §9.3).
   */
  stopTrace(path: string): Promise<string | null>
  close(): Promise<void>
}

// ---------------------------------------------------------------- verdicts and findings

export const verdictSchema = z.enum([
  'confirmed',
  'suspected',
  'spec-question',
  'pass',
  'not-verified',
])

export const oracleKindSchema = z.enum(['generic', 'specification', 'consistency', 'judgment'])

/** One oracle result for a transition `before --action--> after`. */
export const oracleResultSchema = z.object({
  oracle: z.string().min(1),
  kind: oracleKindSchema,
  passed: z.boolean(),
  /** Expected behaviour and where it comes from (AC text or the generic rule). */
  expected: z.string(),
  source: z.string(),
  actual: z.string(),
  /** Deterministic oracles may confirm a defect; judgment oracles never do (ADR-025). */
  deterministic: z.boolean(),
  /** The target service as a whole failed (5xx everywhere, network down): not a defect. */
  environmentError: z.boolean().default(false),
})

export interface OracleInput {
  before: Observation | null
  action: BrowserAction | null
  /** How the action went (a timeout is evidence too); `null` for the first observation. */
  outcome: ActionOutcome | null
  after: Observation
}

/** Judges transitions without seeing the explorer's reasoning (ADR-023). */
export interface Oracle {
  readonly name: string
  check(input: OracleInput): Promise<z.input<typeof oracleResultSchema>[]>
}

export const findingSchema = z.object({
  id: z.string().regex(/^F-[\w-]+-\d+$/),
  verdict: z.enum(['confirmed', 'suspected', 'spec-question']),
  title: z.string().min(1),
  severity: z.enum(['sev1', 'sev2', 'sev3', 'sev4']),
  refs: z.array(z.string()).default([]),
  oracle: z.string(),
  expected: z.string(),
  source: z.string(),
  actual: z.string(),
  /** Human-readable reproduction steps and the same steps in replayable form. */
  steps: z.array(z.string()),
  actions: z.array(z.object({ action: browserActionSchema, locator: locatorSchema.optional() })),
  reproduction: z.object({
    attempts: z.number().int().nonnegative(),
    reproduced: z.number().int().nonnegative(),
  }),
  evidence: z.object({
    screenshots: z.array(z.string()).default([]),
    trace: z.string().optional(),
    events: z.array(browserEventSchema).default([]),
  }),
  url: z.string(),
  /**
   * The design row that failed (design-mode findings, minimized setup). Lets `qa explore promote`
   * replay it and write the regression test from the requirement's own checks (track B5).
   */
  row: designRowSchema.optional(),
})

export const notVerifiedSchema = z.object({ reason: z.string().min(1), detail: z.string() })

export const stopReasonSchema = z.enum([
  'goal-reached',
  'max-steps',
  'max-wall-time',
  'no-progress',
  'no-candidates',
  'safety-stop',
  'environment-error',
  'stopped-by-user',
])

/** `run.json`: the summary of one exploration run. */
export const explorationRunSchema = z.object({
  id: z.string().regex(/^[\w-]+$/),
  environment: z.string(),
  baseUrl: z.string(),
  mode: z.enum(['explore', 'design']),
  policy: z.string(),
  startedAt: z.string(),
  finishedAt: z.string(),
  stopReason: stopReasonSchema,
  usage: z.object({
    steps: z.number().int().nonnegative(),
    llmCalls: z.number().int().nonnegative(),
    tokens: z.number().int().nonnegative(),
    wallMs: z.number().nonnegative(),
  }),
  coverage: z.object({
    states: z.number().int().nonnegative(),
    transitions: z.number().int().nonnegative(),
    /** Distinct pairs of consecutive transitions (1-switch coverage, §4.3). */
    transitionPairs: z.number().int().nonnegative().default(0),
    /** Design rows run / passed (design mode, track B3). */
    designRows: z.number().int().nonnegative().default(0),
  }),
  verdicts: z.object({
    confirmed: z.number().int().nonnegative(),
    suspected: z.number().int().nonnegative(),
    'spec-question': z.number().int().nonnegative(),
    pass: z.number().int().nonnegative(),
    'not-verified': z.number().int().nonnegative(),
  }),
  notVerified: z.array(notVerifiedSchema).default([]),
  findings: z.array(findingSchema).default([]),
})

/** One line of `journal.ndjson` (append-only, docs/blackbox-qa.md §4.5). */
export const journalEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('start'),
    at: z.string(),
    runId: z.string(),
    environment: z.string(),
  }),
  z.object({
    type: z.literal('observe'),
    at: z.string(),
    step: z.number().int().nonnegative(),
    url: z.string(),
    state: z.string(),
    elements: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('act'),
    at: z.string(),
    step: z.number().int().nonnegative(),
    action: browserActionSchema,
    locator: locatorSchema.optional(),
    signature: z.string(),
    outcome: actionOutcomeSchema,
  }),
  /** Why the policy chose the next action (track B4): the LLM's reason, or the fallback. */
  z.object({
    type: z.literal('decide'),
    at: z.string(),
    step: z.number().int().nonnegative(),
    by: z.enum(['llm', 'deterministic']),
    signature: z.string(),
    reason: z.string(),
    /** Set when the LLM was asked but its answer was not used (invalid, error, budget). */
    fallback: z.string().optional(),
    tokens: z.number().int().nonnegative().optional(),
  }),
  z.object({
    type: z.literal('oracle'),
    at: z.string(),
    step: z.number().int().nonnegative(),
    result: oracleResultSchema,
  }),
  z.object({
    type: z.literal('stop'),
    at: z.string(),
    reason: stopReasonSchema,
    detail: z.string(),
  }),
])

export type Verdict = z.output<typeof verdictSchema>
export type OracleResult = z.output<typeof oracleResultSchema>
export type Finding = z.output<typeof findingSchema>
export type StopReason = z.output<typeof stopReasonSchema>
export type ExplorationRun = z.output<typeof explorationRunSchema>
export type JournalEvent = z.output<typeof journalEventSchema>

/**
 * `checkpoint.json` of the explorer: what `qa explore resume` needs to continue a run without
 * repeating it (docs/blackbox-qa.md §4.5).
 */
export const explorerCheckpointSchema = z.object({
  step: z.number().int().nonnegative(),
  /** Page of the last observation: the resumed run starts there. */
  url: z.string().default(''),
  states: z.record(z.string(), z.object({ path: z.string(), pending: z.boolean() })),
  tried: z.record(z.string(), z.number().int().nonnegative()),
  banned: z.array(z.string()),
  usage: z
    .object({ llmCalls: z.number().int().nonnegative(), tokens: z.number().int().nonnegative() })
    .default({ llmCalls: 0, tokens: 0 }),
})
export type ExplorerCheckpoint = z.output<typeof explorerCheckpointSchema>

/** Persistence of a run (journal + checkpoint), behind an interface so tests can keep it in memory. */
export interface ExplorationStore {
  append(event: JournalEvent): Promise<void>
  saveCheckpoint(data: unknown): Promise<void>
  loadCheckpoint(): Promise<unknown | undefined>
  /** `qa explore stop <run-id>` asked this run to stop (checked once a step). */
  stopRequested?(): Promise<boolean>
  /** Saves a binary artifact and returns its path relative to the run folder. */
  saveArtifact(name: string, data: Uint8Array): Promise<string>
  saveRun(run: ExplorationRun): Promise<void>
}

// ---------------------------------------------------------------- evaluation (§10)

const validRegex = (value: string) => {
  try {
    new RegExp(value)
    return true
  } catch {
    return false
  }
}
const regexString = z.string().min(1).refine(validRegex, 'must be a valid regular expression')

export const faultIdSchema = z.string().regex(/^F\d{2,}$/, 'must look like F01')

/** Kinds of injected faults (docs/blackbox-qa.md §10.2). */
export const faultKindSchema = z.enum([
  'server-error',
  'uncaught-exception',
  'raw-value',
  'broken-link',
  'console-error',
  'validation',
  'logic',
  'state',
  'consistency',
  'authorization',
  'intermittent',
  'spec-gap',
])

/**
 * How a finding is recognised as this fault: one of `oracles` reported it, and the regular
 * expressions match (`url` against the finding's URL or its symptom, `actual` against the symptom).
 */
export const faultSignatureSchema = z.object({
  oracles: z.array(z.string().min(1)).min(1),
  url: regexString.optional(),
  actual: regexString.optional(),
})

export const faultSchema = z.object({
  id: faultIdSchema,
  title: z.string().min(1),
  /** The requirement the fault breaks: `REQ-008:AC2`, or `REQ-009` for a gap in the spec. */
  ref: z.string().regex(/^REQ-\d{3,}(:AC\d+)?$/),
  kind: faultKindSchema,
  /** The verdict a correct agent gives (§5.3). */
  expected: z.enum(['confirmed', 'suspected', 'spec-question']),
  /** Held-out faults are measured but never used to tune the agent (§13). */
  heldOut: z.boolean().default(false),
  detect: faultSignatureSchema,
  note: z.string().optional(),
})

export const faultCatalogSchema = z.object({
  version: z.literal(1),
  target: z.object({
    /** `qa.config` `blackbox.environments` name of the system under test. */
    environment: z.string().min(1),
    /**
     * Shell command that switches the active faults, run before every exploration.
     * `{faults}` becomes `F01,F02` (empty for the control run), `{seed}` the repeat number.
     */
    apply: z.string().includes('{faults}'),
    /** The charter of the evaluation may allow irreversible actions (the target is reset). */
    allowRisky: z.boolean().default(false),
    maxSteps: z.number().int().nonnegative().default(60),
    /** Requirements whose ```qa-checks rows run in design mode after the exploration (B3). */
    requirements: z.array(z.string().regex(/^REQ-\d{3,}$/)).default([]),
  }),
  faults: z
    .array(faultSchema)
    .min(1)
    .refine(
      (list) => new Set(list.map((f) => f.id)).size === list.length,
      'fault ids must be unique',
    ),
})

export const CONTROL_SCENARIO = 'control'

/** One exploration of the evaluation: a fault (or the control build) and a repeat. */
export const evalRunSchema = z.object({
  scenario: z.union([faultIdSchema, z.literal(CONTROL_SCENARIO)]),
  repeat: z.number().int().positive(),
  runId: z.string().regex(/^[\w-]+$/),
  stopReason: stopReasonSchema,
  usage: explorationRunSchema.shape.usage,
  coverage: explorationRunSchema.shape.coverage,
  findings: z.array(
    z.object({
      id: z.string(),
      verdict: findingSchema.shape.verdict,
      oracle: z.string(),
      url: z.string(),
      actual: z.string(),
      /** The fault this finding was recognised as, or null (noise, or the control build). */
      matched: faultIdSchema.nullable(),
      /** Replays without the LLM (track B3); absent in reports of earlier versions. */
      reproduction: findingSchema.shape.reproduction.optional(),
    }),
  ),
})

const rate = z.number().min(0).max(1).nullable()

export const evalFaultResultSchema = z.object({
  id: faultIdSchema,
  kind: faultKindSchema,
  expected: faultSchema.shape.expected,
  heldOut: z.boolean(),
  repeats: z.number().int().nonnegative(),
  /** Repeats with at least one matching finding. */
  detected: z.number().int().nonnegative(),
  /** Repeats whose matching findings include the expected verdict. */
  verdictCorrect: z.number().int().nonnegative(),
})

export const evalMetricsSchema = z.object({
  /** Detected (fault, repeat) pairs / all fault runs. */
  recall: rate,
  recallHeldOut: rate,
  /** Faults detected in at least one repeat / faults run. */
  recallAny: rate,
  /** Matching `confirmed` findings / all `confirmed` findings of fault runs. */
  confirmedPrecision: rate,
  /** Findings of fault runs that match no fault / all findings of fault runs. */
  unmatchedRate: rate,
  /** Findings per control run (the build without faults): every one is a false positive. */
  controlFindingsPerRun: z.object({
    confirmed: z.number().nonnegative().nullable(),
    suspected: z.number().nonnegative().nullable(),
    'spec-question': z.number().nonnegative().nullable(),
  }),
  /**
   * Repeats that detected a fault / repeats, over the faults detected at least once. Replay-based
   * reproduction (§10.3) needs the Replayer of B3; until then this measures re-detection.
   */
  redetectionRate: rate,
  reproductionRate: rate,
  /** Detected fault runs whose matching findings carry the expected verdict / detected fault runs. */
  verdictAccuracy: rate,
  cost: z.object({
    runs: z.number().int().nonnegative(),
    steps: z.number().int().nonnegative(),
    wallMs: z.number().nonnegative(),
    llmCalls: z.number().int().nonnegative(),
    tokens: z.number().int().nonnegative(),
    meanStepsPerRun: z.number().nonnegative().nullable(),
    stepsPerDetection: z.number().nonnegative().nullable(),
  }),
})

/** `reports/explore-eval/eval.json` (docs/blackbox-qa.md §10.3). */
export const evalReportSchema = z.object({
  version: z.literal(1),
  generatedAt: z.string(),
  environment: z.string(),
  policy: z.string(),
  runs: z.array(evalRunSchema),
  faults: z.array(evalFaultResultSchema),
  metrics: evalMetricsSchema,
})

export type FaultSignature = z.output<typeof faultSignatureSchema>
export type Fault = z.output<typeof faultSchema>
export type FaultCatalog = z.output<typeof faultCatalogSchema>
export type EvalRun = z.output<typeof evalRunSchema>
export type EvalFaultResult = z.output<typeof evalFaultResultSchema>
export type EvalMetrics = z.output<typeof evalMetricsSchema>
export type EvalReport = z.output<typeof evalReportSchema>
