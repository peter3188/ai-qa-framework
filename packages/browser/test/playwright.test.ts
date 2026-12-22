import { checkEnvironment, blackboxEnvironmentSchema, type ResolvedEnvironment } from '@aqf/core'
import type { Browser } from '@playwright/test'
import { describe, expect, it } from 'vitest'
import { createPlaywrightDriver } from '../src/index.ts'

type Listener = (arg: unknown) => void

/** The small part of Playwright's Page / BrowserContext / Browser the driver uses. */
class FakePage {
  readonly calls: string[]
  readonly listeners = new Map<string, Listener[]>()
  currentUrl = 'about:blank'
  snapshot = ''
  /** Snapshots returned before `snapshot` (a page that is still rendering). */
  rendering: string[] = []
  titleText = 'Shop'
  failWith: string | undefined
  /** When set, locators answer count() / isVisible() (failure diagnostics). */
  matches: number | undefined
  visible = false
  /** Attributes of every input, for constraintsOf. */
  attributes: Record<string, string> = {}
  readonly frame = { url: () => this.currentUrl }
  readonly keyboard = { press: async (key: string) => this.record(`press ${key}`) }

  constructor(calls: string[]) {
    this.calls = calls
  }

  record(call: string) {
    if (this.failWith) {
      const message = this.failWith
      this.failWith = undefined
      throw new Error(`${message}\nCall log: …`)
    }
    this.calls.push(call)
  }
  on(event: string, listener: Listener) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
  }
  emit(event: string, arg: unknown) {
    for (const listener of this.listeners.get(event) ?? []) listener(arg)
  }
  mainFrame() {
    return this.frame
  }
  navigateTo(url: string) {
    this.currentUrl = url
    this.emit('framenavigated', this.frame)
  }
  async goto(url: string) {
    this.record(`goto ${url}`)
    this.navigateTo(url)
  }
  url() {
    return this.currentUrl
  }
  async title() {
    return this.titleText
  }
  locator(selector: string) {
    return { selector, ariaSnapshot: async () => this.rendering.shift() ?? this.snapshot }
  }
  getByRole(role: string, options?: { name: string; exact: boolean }) {
    const label = options ? `${role} "${options.name}" exact=${options.exact}` : role
    return {
      count: async () => {
        if (this.matches === undefined) throw new Error('count is not faked')
        return this.matches
      },
      nth: (n: number) => ({
        isVisible: async () => this.visible,
        click: async (options?: { clickCount?: number }) =>
          this.record(
            `click ${label} #${n}${options?.clickCount ? ` x${options.clickCount}` : ''}`,
          ),
        evaluate: async <R>(fn: (node: unknown) => R): Promise<R> =>
          fn({
            getAttribute: (name: string) => this.attributes[name] ?? null,
            hasAttribute: (name: string) => name in this.attributes,
          }),
        hover: async () => this.record(`hover ${label} #${n}`),
        fill: async (value: string) => this.record(`fill ${label} #${n} = ${value}`),
        selectOption: async (option: string) => this.record(`select ${label} #${n} = ${option}`),
      }),
    }
  }
  async goBack() {
    this.record('back')
  }
  async reload() {
    this.record('reload')
  }
  async waitForLoadState() {}
  async waitForEvent(event: string) {
    this.record(`wait ${event}`)
  }
  async screenshot(options: { path: string; mask: { selector: string }[] }) {
    this.record(`screenshot ${options.path} mask=${options.mask.map((m) => m.selector).join(',')}`)
  }
}

interface FakeRequest {
  method: string
  url: string
  resourceType: string
  navigation?: boolean
  mainFrame?: boolean
}

function fakeBrowser() {
  const calls: string[] = []
  const page = new FakePage(calls)
  let guard: ((route: unknown) => Promise<unknown>) | undefined
  const context = {
    setDefaultTimeout: (ms: number) => calls.push(`timeout ${ms}`),
    route: async (pattern: string, handler: (route: unknown) => Promise<unknown>) => {
      calls.push(`route ${pattern}`)
      guard = handler
    },
    newPage: async () => page,
    tracing: {
      start: async () => calls.push('trace start'),
      stop: async (options?: { path: string }) =>
        calls.push(`trace stop ${options?.path ?? '(discarded)'}`),
    },
    close: async () => calls.push('context close'),
  }
  const browser = {
    newContext: async (options: { baseURL: string; serviceWorkers: string }) => {
      calls.push(`context ${options.baseURL} sw=${options.serviceWorkers}`)
      return context
    },
    close: async () => calls.push('browser close'),
  }
  /** Sends a request through the driver's network guard; returns continue / abort <code>. */
  async function request(r: FakeRequest) {
    let result = ''
    await guard?.({
      request: () => ({
        method: () => r.method,
        url: () => r.url,
        resourceType: () => r.resourceType,
        isNavigationRequest: () => r.navigation ?? false,
        frame: () => (r.mainFrame ? page.frame : {}),
      }),
      continue: async () => {
        result = 'continue'
      },
      abort: async (code: string) => {
        result = `abort ${code}`
      },
    })
    return result
  }
  return { calls, page, request, launch: async () => browser as unknown as Browser }
}

function environment(input: Record<string, unknown> = {}): ResolvedEnvironment {
  const check = checkEnvironment(
    blackboxEnvironmentSchema.parse({ name: 'local', baseUrl: 'http://127.0.0.1:3100/', ...input }),
    { denyHostPatterns: [] },
  )
  if (!check.ok) throw new Error(check.reasons.join())
  return check.environment
}

async function openDriver(
  input: Record<string, unknown> = {},
  env: Record<string, string> = {},
  stableIntervalMs = 0,
) {
  const fake = fakeBrowser()
  const driver = createPlaywrightDriver({
    launch: fake.launch,
    env,
    actionTimeoutMs: 1234,
    stableIntervalMs,
  })
  await driver.open(environment(input))
  return { ...fake, driver }
}

describe('createPlaywrightDriver: open', () => {
  it('opens the base URL in a fresh context with the network guard installed', async () => {
    const { calls, driver } = await openDriver()
    expect(driver.name).toBe('playwright')
    expect(calls).toEqual([
      'context http://127.0.0.1:3100/ sw=block',
      'timeout 1234',
      'route **/*',
      'goto http://127.0.0.1:3100/',
    ])
  })

  it('refuses to act before it is opened', async () => {
    const driver = createPlaywrightDriver({ launch: fakeBrowser().launch })
    expect(await driver.act({ kind: 'back' })).toMatchObject({
      ok: false,
      error: 'the browser is not open',
    })
    await expect(driver.observe()).rejects.toThrow('the browser is not open')
  })
})

describe('network guard (docs/blackbox-qa.md §9.2)', () => {
  it('blocks mutations in a read-only environment and records them', async () => {
    const { request, driver } = await openDriver({ allowMutations: ['POST /api/login'] })
    expect(
      await request({
        method: 'GET',
        url: 'http://127.0.0.1:3100/api/cart',
        resourceType: 'fetch',
      }),
    ).toBe('continue')
    expect(
      await request({
        method: 'POST',
        url: 'http://127.0.0.1:3100/api/login',
        resourceType: 'fetch',
      }),
    ).toBe('continue')
    expect(
      await request({
        method: 'DELETE',
        url: 'http://127.0.0.1:3100/api/cart/1',
        resourceType: 'fetch',
      }),
    ).toBe('abort blockedbyclient')
    const observation = await driver.observe()
    expect(observation.events.filter((e) => e.kind === 'blocked')).toEqual([
      {
        kind: 'blocked',
        method: 'DELETE',
        url: 'http://127.0.0.1:3100/api/cart/1',
        reason: '읽기 전용 환경의 변경 요청: DELETE /api/cart/1',
      },
    ])
    // A blocked sub-request does not stop the run.
    expect(await driver.act({ kind: 'reload' })).toMatchObject({ ok: true })
  })

  it('stops the run when the main frame is sent to another host', async () => {
    const { request, driver, calls } = await openDriver()
    expect(
      await request({
        method: 'GET',
        url: 'https://evil.test/',
        resourceType: 'document',
        navigation: true,
        mainFrame: true,
      }),
    ).toBe('abort blockedbyclient')
    const outcome = await driver.act({ kind: 'reload' })
    expect(outcome).toEqual({
      ok: false,
      durationMs: 0,
      error: '허용 목록 밖 호스트: evil.test',
      stop: '허용 목록 밖 호스트: evil.test',
    })
    expect(calls).not.toContain('reload')
  })

  it('keeps going when an iframe navigation is blocked', async () => {
    const { request, driver } = await openDriver()
    await request({
      method: 'GET',
      url: 'https://ads.test/',
      resourceType: 'document',
      navigation: true,
    })
    expect(await driver.act({ kind: 'reload' })).toMatchObject({ ok: true })
  })

  it('stops when a navigation lands outside the allowed hosts', async () => {
    const { page, driver } = await openDriver()
    page.navigateTo('https://elsewhere.test/login')
    expect((await driver.act({ kind: 'back' })).stop).toBe('허용 목록 밖으로 이동: elsewhere.test')
  })

  it('reports a stop that happens during an action', async () => {
    const { page, driver } = await openDriver()
    page.snapshot = '- link "Out"'
    await driver.observe()
    page.getByRole = () => ({
      count: async () => 1,
      nth: () => ({
        click: async () => page.navigateTo('chrome-error://chromewebdata/'),
        hover: async () => {},
        fill: async () => {},
        selectOption: async () => {},
        isVisible: async () => true,
        evaluate: async <R>(): Promise<R> => undefined as R,
      }),
    })
    const outcome = await driver.act({ kind: 'click', ref: 'e1' })
    expect(outcome).toMatchObject({
      ok: true,
      stop: '허용 목록 밖으로 이동: chrome-error://chromewebdata/',
    })
  })
})

describe('observe', () => {
  it('waits until the page stops changing before it lists elements', async () => {
    const { page, driver } = await openDriver({}, {}, 1)
    page.rendering = ['- link "바게트"', '- link "바나나"']
    page.snapshot = '- link "Green Tea"'
    const observation = await driver.observe()
    expect(observation.elements.map((e) => e.name)).toEqual(['Green Tea'])
    expect(page.rendering).toEqual([])
  })

  it('returns the page, its interactive elements and the events since the last observation', async () => {
    const { page, driver } = await openDriver()
    page.snapshot = '- heading "Cart"\n- spinbutton "수량": "2"\n- button "Save"'
    page.emit('response', {
      url: () => 'http://127.0.0.1:3100/api/cart',
      status: () => 500,
      request: () => ({ method: () => 'GET', resourceType: () => 'fetch' }),
    })
    page.emit('console', { type: () => 'error', text: () => 'boom' })
    page.emit('console', { type: () => 'log', text: () => 'noise' })
    page.emit('console', { type: () => 'warning', text: () => 'careful' })
    page.emit('pageerror', new Error('TypeError: x is undefined'))
    let dismissed = false
    page.emit('dialog', {
      type: () => 'alert',
      message: () => 'Saved',
      dismiss: async () => {
        dismissed = true
      },
    })
    page.emit('framenavigated', {})

    const observation = await driver.observe({ screenshot: 'artifacts/1.png' })
    expect(observation).toEqual({
      url: 'http://127.0.0.1:3100/',
      title: 'Shop',
      snapshot: page.snapshot,
      elements: [
        { ref: 'e1', role: 'spinbutton', name: '수량', disabled: false, value: '2' },
        { ref: 'e2', role: 'button', name: 'Save', disabled: false },
      ],
      events: [
        { kind: 'navigation', url: 'http://127.0.0.1:3100/' },
        {
          kind: 'response',
          method: 'GET',
          url: 'http://127.0.0.1:3100/api/cart',
          status: 500,
          resourceType: 'fetch',
        },
        { kind: 'console', level: 'error', text: 'boom' },
        { kind: 'console', level: 'warning', text: 'careful' },
        { kind: 'page-error', message: 'TypeError: x is undefined' },
        { kind: 'dialog', type: 'alert', message: 'Saved' },
      ],
      screenshot: 'artifacts/1.png',
    })
    expect(dismissed).toBe(true)
    expect(page.calls).toContain('screenshot artifacts/1.png mask=input[type=password]')
    expect((await driver.observe()).events).toEqual([])
    expect(driver.locatorOf('e2')).toEqual({ role: 'button', name: 'Save', nth: 0 })
    expect(driver.locatorOf('e9')).toBeUndefined()
  })
})

describe('act', () => {
  it('acts on elements by role and exact accessible name, unnamed ones by position', async () => {
    const { page, driver, calls } = await openDriver()
    page.snapshot = '- button "Save"\n- button "Save"\n- textbox\n- combobox "Size"\n- link "Help"'
    await driver.observe()
    for (const action of [
      { kind: 'click', ref: 'e2' },
      { kind: 'fill', ref: 'e3', value: '5' },
      { kind: 'select', ref: 'e4', option: 'L' },
      { kind: 'hover', ref: 'e5' },
      { kind: 'press', key: 'Enter' },
      { kind: 'navigate', path: '/cart?x=1' },
      { kind: 'back' },
      { kind: 'reload' },
      { kind: 'wait', for: 'dialog' },
      { kind: 'wait', for: 'network-idle' },
    ] as const) {
      expect(await driver.act(action), action.kind).toMatchObject({ ok: true })
    }
    expect(calls.slice(4)).toEqual([
      'click button "Save" exact=true #1',
      'fill textbox #0 = 5',
      'select combobox "Size" exact=true #0 = L',
      'hover link "Help" exact=true #0',
      'press Enter',
      'goto http://127.0.0.1:3100/cart?x=1',
      'back',
      'reload',
      'wait dialog',
    ])
  })

  it('adds how many elements matched and whether the target was visible', async () => {
    const { page, driver } = await openDriver()
    page.snapshot = '- link "전체"'
    await driver.observe()
    page.matches = 0
    page.failWith = 'Timeout 5000ms exceeded.'
    expect(await driver.act({ kind: 'click', ref: 'e1' })).toMatchObject({
      error: 'link "전체": Timeout 5000ms exceeded. [matches=0, visible=false]',
      target: { matches: 0, visible: false },
    })
    page.matches = 2
    page.visible = true
    page.failWith = 'Timeout 5000ms exceeded.'
    expect(await driver.act({ kind: 'click', ref: 'e1' })).toMatchObject({
      error: 'link "전체": Timeout 5000ms exceeded. [matches=2, visible=true]',
      target: { matches: 2, visible: true },
    })
  })

  it('names the element in the error: role, name and position among equal ones', async () => {
    const { page, driver } = await openDriver()
    page.snapshot = '- button "변경"\n- button "변경"\n- textbox'
    await driver.observe()
    const failing = async (action: Parameters<typeof driver.act>[0]) => {
      page.failWith = 'Timeout 5000ms exceeded.'
      return (await driver.act(action)).error
    }
    expect(await failing({ kind: 'click', ref: 'e2' })).toBe(
      'button "변경" #2: Timeout 5000ms exceeded.',
    )
    expect(await failing({ kind: 'fill', ref: 'e3', value: 'x' })).toBe(
      'textbox: Timeout 5000ms exceeded.',
    )
    expect(await failing({ kind: 'reload' })).toBe('Timeout 5000ms exceeded.')
  })

  it('returns the first line of an error instead of throwing', async () => {
    const { page, driver } = await openDriver()
    page.snapshot = '- button "Save"'
    await driver.observe()
    page.failWith = 'Timeout 5000ms exceeded.'
    const outcome = await driver.act({ kind: 'click', ref: 'e1' })
    expect(outcome.ok).toBe(false)
    expect(outcome.error).toBe('button "Save": Timeout 5000ms exceeded.')
    expect(outcome.stop).toBeUndefined()
    expect(await driver.act({ kind: 'click', ref: 'e7' })).toMatchObject({
      ok: false,
      error: 'unknown element ref e7 (observe first)',
    })
  })

  it('never navigates to another host, whatever the path', async () => {
    const { driver } = await openDriver({ baseUrl: 'http://127.0.0.1:3100/app/' })
    // Paths are validated by the schema; the driver checks the resolved URL again.
    expect(await driver.act({ kind: 'navigate', path: '/\\evil.test' })).toMatchObject({
      ok: false,
    })
  })
})

describe('waitFor', () => {
  it('waits until the text shows (a timed game round ending)', async () => {
    const { page, driver } = await openDriver()
    page.rendering = ['- text: 남은 시간 2초', '- text: 남은 시간 1초']
    page.snapshot = '- heading "게임 끝!" [level=2]'
    const outcome = await driver.act({ kind: 'waitFor', text: '게임 끝', timeoutMs: 5_000 })
    expect(outcome).toMatchObject({ ok: true })
    expect(page.rendering).toEqual([])
  })

  it('accepts /regex/ and fails when the text does not show in time', async () => {
    const { page, driver } = await openDriver()
    page.snapshot = '- text: 12,345점'
    expect(
      await driver.act({ kind: 'waitFor', text: '/\\d+,\\d+점/', timeoutMs: 500 }),
    ).toMatchObject({
      ok: true,
    })
    const late = await driver.act({ kind: 'waitFor', text: '랭킹 등록 완료', timeoutMs: 300 })
    expect(late.ok).toBe(false)
    expect(late.error).toContain('"랭킹 등록 완료" did not show within 300 ms')
  })
})

describe('settle after an action', () => {
  it('waits for requests the click started (a client-side log-in) before returning', async () => {
    const { page, driver } = await openDriver()
    page.snapshot = '- button "로그인"'
    await driver.observe()
    page.emit('request', {})
    let finished = false
    setTimeout(() => {
      finished = true
      page.emit('requestfinished', {})
    }, 60)
    expect(await driver.act({ kind: 'click', ref: 'e1' })).toMatchObject({ ok: true })
    expect(finished).toBe(true)
  })

  it('also waits for a request that starts shortly after the click returns', async () => {
    const { page, driver } = await openDriver()
    page.snapshot = '- button "데모 계정으로 로그인"'
    await driver.observe()
    let finished = false
    setTimeout(() => page.emit('request', {}), 30)
    setTimeout(() => {
      finished = true
      page.emit('requestfinished', {})
    }, 90)
    expect(await driver.act({ kind: 'click', ref: 'e1' })).toMatchObject({ ok: true })
    expect(finished).toBe(true)
  })

  it('counts failed (blocked) requests as finished', async () => {
    const { page, driver } = await openDriver()
    page.snapshot = '- button "저장"'
    await driver.observe()
    page.emit('request', {})
    page.emit('requestfailed', {})
    const started = Date.now()
    expect(await driver.act({ kind: 'click', ref: 'e1' })).toMatchObject({ ok: true })
    expect(Date.now() - started).toBeLessThan(1_000)
  })
})

describe('secrets (docs/blackbox-qa.md §9.3)', () => {
  it('types secrets from the environment and never reports their value', async () => {
    const { page, driver, calls } = await openDriver({}, { QA_PASSWORD: 's3cr3t!' })
    page.snapshot = '- textbox "Password"'
    await driver.observe()
    await driver.startTrace()
    expect(
      await driver.act({ kind: 'fill', ref: 'e1', value: { secret: 'QA_PASSWORD' } }),
    ).toMatchObject({ ok: true })
    expect(calls).toContain('fill textbox "Password" exact=true #0 = s3cr3t!')

    page.snapshot = '- textbox "Password": s3cr3t!'
    page.titleText = 'Hello s3cr3t!'
    page.emit('console', { type: () => 'error', text: () => 'bad password s3cr3t!' })
    const observation = await driver.observe()
    expect(JSON.stringify(observation)).not.toContain('s3cr3t!')
    expect(observation.elements[0]?.value).toBe('••••')
    expect(observation.title).toBe('Hello ••••')

    // Traces record typed text, so a run that typed a secret keeps none.
    expect(await driver.stopTrace('trace.zip')).toBeNull()
    expect(calls).toContain('trace stop (discarded)')
  })

  it('fails the action when the secret is not set', async () => {
    const { page, driver } = await openDriver()
    page.snapshot = '- textbox "Password"'
    await driver.observe()
    expect(
      await driver.act({ kind: 'fill', ref: 'e1', value: { secret: 'QA_MISSING' } }),
    ).toMatchObject({
      ok: false,
      error: 'textbox "Password": secret QA_MISSING is not set',
    })
  })

  it('keeps the trace when no secret was typed, and closes cleanly twice', async () => {
    const { driver, calls } = await openDriver()
    await driver.startTrace()
    expect(await driver.stopTrace('run/trace.zip')).toBe('run/trace.zip')
    expect(calls).toContain('trace stop run/trace.zip')
    await driver.close()
    await driver.close()
    expect(calls.filter((c) => c.endsWith('close'))).toEqual(['context close', 'browser close'])
  })
})

describe('track B3 additions', () => {
  it('double clicks without waiting in between', async () => {
    const { page, driver, calls } = await openDriver()
    page.snapshot = '- button "결제하기"'
    await driver.observe()
    expect(await driver.act({ kind: 'click', ref: 'e1', count: 2 })).toMatchObject({ ok: true })
    expect(calls.at(-1)).toBe('click button "결제하기" exact=true #0 x2')
  })

  it('reads the HTML constraints of a field', async () => {
    const { page, driver } = await openDriver()
    page.snapshot = '- textbox "받는 사람"'
    await driver.observe()
    page.attributes = { type: 'text', maxlength: '20', required: '' }
    expect(await driver.constraintsOf?.('e1')).toEqual({
      type: 'text',
      required: true,
      maxLength: 20,
    })
    page.attributes = { type: 'number', min: '1', max: '99', step: 'any' }
    expect(await driver.constraintsOf?.('e1')).toEqual({
      type: 'number',
      required: false,
      min: 1,
      max: 99,
    })
    expect(await driver.constraintsOf?.('e9')).toBeUndefined()
  })

  it('starts clean when it is opened again (design rows, replays)', async () => {
    const { page, driver } = await openDriver()
    page.navigateTo('https://evil.example/')
    expect((await driver.act({ kind: 'reload' })).stop).toContain('허용 목록 밖으로 이동')
    await driver.close()
    await driver.open(environment({}))
    expect(await driver.act({ kind: 'reload' })).toMatchObject({ ok: true })
  })
})
