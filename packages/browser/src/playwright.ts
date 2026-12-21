import {
  decideRequest,
  fieldConstraintsSchema,
  hostOf,
  isHostAllowed,
  namePatternOf,
  observationSchema,
  type ActionOutcome,
  type BrowserAction,
  type BrowserDriver,
  type BrowserEvent,
  type FieldConstraints,
  type InputValue,
  type Locator,
  type Observation,
  type ResolvedEnvironment,
} from '@aqf/core'
import type { Browser, BrowserContext, Page, Route } from '@playwright/test'
import { parseAriaSnapshot, redact, type ParsedElement } from './aria.ts'

export interface PlaywrightDriverOptions {
  /** Starts the browser. Default: headless Chromium from @playwright/test. */
  launch?: () => Promise<Browser>
  /** Where `{ secret: NAME }` values are read from. Default: process.env. */
  env?: Readonly<Record<string, string | undefined>>
  /** Timeout of one action (click, fill …). */
  actionTimeoutMs?: number
  /** How long to wait for the network to go idle after an action. */
  settleTimeoutMs?: number
  /**
   * Gap between two aria snapshots that must be equal before an observation is taken. The load
   * state does not cover client-side navigation (an SPA renders after `networkidle` resolved), so
   * observing too early lists elements that are gone a moment later. 0 = take the first snapshot.
   */
  stableIntervalMs?: number
}

type Role = Parameters<Page['getByRole']>[0]

const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? ''

async function defaultLaunch(): Promise<Browser> {
  const { chromium } = await import('@playwright/test')
  return chromium.launch({ headless: true })
}

/**
 * The reference BrowserDriver (docs/blackbox-qa.md §6.2, ADR-022): in-process Playwright, so the
 * network guard (§9.2) runs on every request and replays use the same engine.
 */
export function createPlaywrightDriver(options: PlaywrightDriverOptions = {}): BrowserDriver {
  const launch = options.launch ?? defaultLaunch
  const env = options.env ?? process.env
  const actionTimeout = options.actionTimeoutMs ?? 5_000
  const settleTimeout = options.settleTimeoutMs ?? 3_000
  const stableInterval = options.stableIntervalMs ?? 150

  let browser: Browser | undefined
  let context: BrowserContext | undefined
  let page: Page | undefined
  let environment: ResolvedEnvironment | undefined
  let events: BrowserEvent[] = []
  let elements: ParsedElement[] = []
  let stopReason: string | undefined
  const secrets = new Set<string>()

  const clean = (text: string) => redact(text, secrets)
  const stop = (reason: string) => {
    stopReason ??= reason
  }
  const opened = () => {
    if (!page || !context || !environment) throw new Error('the browser is not open')
    return { page, context, environment }
  }
  /** Requests the page started and that have not finished (fetch/XHR included). */
  let inFlight = 0
  /** Last time a request started or ended. */
  let lastActivity = 0
  const settle = async () => {
    await opened()
      .page.waitForLoadState('networkidle', { timeout: settleTimeout })
      .catch(() => undefined)
    // The load state is reached once per document: fetches a click starts later (log in, add to
    // cart) are not covered. Wait until no request is in flight and the network has been quiet for
    // `quiet` ms — a handler often chains requests (log in → refresh session → navigate), and the
    // first one may not have started yet when the click returns.
    const quiet = Math.min(100, settleTimeout)
    const started = Date.now()
    const deadline = started + settleTimeout
    lastActivity = Math.max(lastActivity, started)
    while (Date.now() < deadline) {
      if (inFlight === 0 && Date.now() - lastActivity >= quiet) return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }

  /** The aria snapshot once two reads `stableInterval` apart agree (at most `settleTimeout`). */
  async function stableSnapshot(p: Page): Promise<string> {
    const read = () => p.locator('body').ariaSnapshot()
    let previous = await read()
    if (stableInterval <= 0) return previous
    const deadline = Date.now() + settleTimeout
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, stableInterval))
      const current = await read()
      if (current === previous) return current
      previous = current
    }
    return previous
  }

  async function guard(route: Route, env: ResolvedEnvironment) {
    const request = route.request()
    const decision = decideRequest(env, {
      method: request.method(),
      url: request.url(),
      resourceType: request.resourceType(),
    })
    if (decision.allow) return route.continue()
    events.push({
      kind: 'blocked',
      method: request.method(),
      url: clean(request.url()),
      reason: decision.reason,
    })
    if (request.isNavigationRequest() && request.frame() === page?.mainFrame()) {
      stop(decision.reason)
    }
    return route.abort('blockedbyclient')
  }

  function byRole(ref: string) {
    const element = elements.find((e) => e.ref === ref)
    if (!element) throw new Error(`unknown element ref ${ref} (observe first)`)
    const { role, name, nth } = element.locator
    const { page: p } = opened()
    const locator =
      name === '' ? p.getByRole(role as Role) : p.getByRole(role as Role, { name, exact: true })
    return { locator, nth }
  }

  function target(ref: string) {
    const { locator, nth } = byRole(ref)
    return locator.nth(nth)
  }

  /**
   * ` [matches=2, visible=false]` after a failed element action: whether the element was gone,
   * duplicated or hidden when the action ran. Empty when it cannot be told.
   */
  async function diagnose(
    action: BrowserAction,
  ): Promise<{ matches: number; visible: boolean } | undefined> {
    if (!('ref' in action) || !elements.some((e) => e.ref === action.ref)) return undefined
    try {
      const { locator, nth } = byRole(action.ref)
      const matches = await locator.count()
      const visible = matches > nth ? await locator.nth(nth).isVisible() : false
      return { matches, visible }
    } catch {
      return undefined
    }
  }

  /** `button "Save" #2: ` — which element an error is about, so reports can tell them apart. */
  function subjectOf(action: BrowserAction): string {
    if (!('ref' in action)) return ''
    const element = elements.find((e) => e.ref === action.ref)
    if (!element) return ''
    const { role, name, nth } = element.locator
    return `${role}${name === '' ? '' : ` "${name}"`}${nth > 0 ? ` #${nth + 1}` : ''}: `
  }

  function valueOf(value: InputValue): string {
    if (typeof value === 'string') return value
    const secret = env[value.secret]
    if (secret === undefined || secret === '') {
      throw new Error(`secret ${value.secret} is not set`)
    }
    secrets.add(secret)
    return secret
  }

  async function perform(action: BrowserAction) {
    const { page: p, environment: e } = opened()
    switch (action.kind) {
      case 'navigate': {
        const url = new URL(action.path, e.baseUrl).toString()
        if (!isHostAllowed(e, url)) throw new Error(`not an allowed host: ${url}`)
        await p.goto(url, { waitUntil: 'domcontentloaded' })
        return
      }
      case 'click':
        return target(action.ref).click(action.count ? { clickCount: action.count } : undefined)
      case 'hover':
        return target(action.ref).hover()
      case 'fill':
        return target(action.ref).fill(valueOf(action.value))
      case 'select':
        await target(action.ref).selectOption(action.option)
        return
      case 'press':
        return p.keyboard.press(action.key)
      case 'back':
        await p.goBack({ waitUntil: 'domcontentloaded' })
        return
      case 'reload':
        await p.reload({ waitUntil: 'domcontentloaded' })
        return
      case 'waitFor': {
        const pattern = namePatternOf(action.text)
        const shows = (snapshot: string) =>
          typeof pattern === 'string' ? snapshot.includes(pattern) : pattern.test(snapshot)
        const deadline = Date.now() + action.timeoutMs
        for (;;) {
          if (shows(clean(await p.locator('body').ariaSnapshot()))) return
          if (Date.now() >= deadline) {
            throw new Error(`"${action.text}" did not show within ${action.timeoutMs} ms`)
          }
          await new Promise((resolve) => setTimeout(resolve, Math.min(500, action.timeoutMs)))
        }
      }
      case 'wait':
        if (action.for === 'dialog') {
          await p.waitForEvent('dialog', { timeout: settleTimeout }).catch(() => undefined)
        }
        return
    }
  }

  return {
    name: 'playwright',

    async open(env: ResolvedEnvironment) {
      // A driver may be reopened for every design row and replay: start clean each time.
      stopReason = undefined
      events = []
      elements = []
      secrets.clear()
      environment = env
      browser = await launch()
      context = await browser.newContext({ baseURL: env.baseUrl, serviceWorkers: 'block' })
      context.setDefaultTimeout(actionTimeout)
      await context.route('**/*', (route) => guard(route, env))
      const p = await context.newPage()
      page = p
      inFlight = 0
      p.on('request', () => {
        inFlight++
        lastActivity = Date.now()
      })
      const done = () => {
        inFlight = Math.max(0, inFlight - 1)
        lastActivity = Date.now()
      }
      p.on('requestfinished', done)
      p.on('requestfailed', done)
      p.on('response', (response) => {
        events.push({
          kind: 'response',
          method: response.request().method(),
          url: clean(response.url()),
          status: response.status(),
          resourceType: response.request().resourceType(),
        })
      })
      p.on('console', (message) => {
        const level = message.type()
        if (level === 'error' || level === 'warning') {
          events.push({ kind: 'console', level, text: clean(message.text()) })
        }
      })
      p.on('pageerror', (error) =>
        events.push({ kind: 'page-error', message: clean(error.message) }),
      )
      p.on('dialog', (dialog) => {
        events.push({ kind: 'dialog', type: dialog.type(), message: clean(dialog.message()) })
        void dialog.dismiss().catch(() => undefined)
      })
      p.on('framenavigated', (frame) => {
        if (frame !== p.mainFrame()) return
        const url = frame.url()
        if (url === 'about:blank') return
        events.push({ kind: 'navigation', url: clean(url) })
        if (!isHostAllowed(env, url)) stop(`허용 목록 밖으로 이동: ${hostOf(url) ?? url}`)
      })
      await p.goto(env.baseUrl, { waitUntil: 'domcontentloaded' })
      await settle()
    },

    async observe(observeOptions = {}): Promise<Observation> {
      const { page: p } = opened()
      const snapshot = clean(await stableSnapshot(p))
      elements = parseAriaSnapshot(snapshot)
      if (observeOptions.screenshot) {
        await p.screenshot({
          path: observeOptions.screenshot,
          mask: [p.locator('input[type=password]')],
        })
      }
      const observation = observationSchema.parse({
        url: clean(p.url()),
        title: clean(await p.title()),
        snapshot,
        elements: elements.map((e) => ({
          ref: e.ref,
          role: e.role,
          name: e.name,
          disabled: e.disabled,
          ...(e.value !== undefined ? { value: e.value } : {}),
          ...(e.url !== undefined ? { url: e.url } : {}),
        })),
        events,
        ...(observeOptions.screenshot ? { screenshot: observeOptions.screenshot } : {}),
      })
      events = []
      return observation
    },

    async act(action: BrowserAction): Promise<ActionOutcome> {
      const started = Date.now()
      const elapsed = () => Math.max(0, Date.now() - started)
      if (stopReason) return { ok: false, durationMs: 0, error: stopReason, stop: stopReason }
      try {
        await perform(action)
        await settle()
        return { ok: true, durationMs: elapsed(), ...(stopReason ? { stop: stopReason } : {}) }
      } catch (error) {
        const target = await diagnose(action)
        const detail = target ? ` [matches=${target.matches}, visible=${target.visible}]` : ''
        return {
          ok: false,
          durationMs: elapsed(),
          error: clean(`${subjectOf(action)}${firstLine(error)}${detail}`),
          ...(stopReason ? { stop: stopReason } : {}),
          ...(target ? { target } : {}),
        }
      }
    },

    locatorOf(ref: string): Locator | undefined {
      return elements.find((e) => e.ref === ref)?.locator
    },

    async constraintsOf(ref: string): Promise<FieldConstraints | undefined> {
      if (!elements.some((e) => e.ref === ref)) return undefined
      try {
        const raw = await target(ref).evaluate((node) => {
          // No DOM lib in this package: only the two attribute methods are needed.
          const el = node as unknown as {
            getAttribute(name: string): string | null
            hasAttribute(name: string): boolean
          }
          const num = (name: string) => {
            const v = el.getAttribute(name)
            return v === null || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v)
          }
          return {
            type: el.getAttribute('type') ?? undefined,
            required: el.hasAttribute('required'),
            min: num('min'),
            max: num('max'),
            step: num('step'),
            minLength: num('minlength'),
            maxLength: num('maxlength'),
            pattern: el.getAttribute('pattern') ?? undefined,
          }
        })
        return fieldConstraintsSchema.parse(
          Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined)),
        )
      } catch {
        return undefined
      }
    },

    async startTrace() {
      await opened().context.tracing.start({ screenshots: true, snapshots: true })
    },

    async stopTrace(path: string) {
      const { context: c } = opened()
      if (secrets.size > 0) {
        await c.tracing.stop()
        return null
      }
      await c.tracing.stop({ path })
      return path
    },

    async close() {
      await context?.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      page = undefined
      context = undefined
      browser = undefined
    },
  }
}
