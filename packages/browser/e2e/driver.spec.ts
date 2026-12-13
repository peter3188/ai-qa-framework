import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { blackboxEnvironmentSchema, checkEnvironment, type ResolvedEnvironment } from '@aqf/core'
import { expect, test } from '@playwright/test'
import { createPlaywrightDriver } from '../src/index.ts'

// Real Chromium against a local fixture server: the guard, refs and redirects as the unit tests
// cannot show them. No external network: the "other host" never resolves.
const PAGE = `<!doctype html><html><head><title>Fixture</title></head><body>
<main>
  <label>Email <input id="email" type="text"></label>
  <label>Password <input id="pw" type="password"></label>
  <button id="save">Save</button>
  <a href="/leave">Leave</a>
  <p id="out"></p>
</main>
<script>
  document.getElementById('save').addEventListener('click', async () => {
    console.error('saving')
    try {
      const res = await fetch('/api/save', { method: 'POST', body: '{}' })
      document.getElementById('out').textContent = 'status ' + res.status
    } catch {
      document.getElementById('out').textContent = 'blocked'
    }
  })
</script>
</body></html>`

let server: Server
let saved = 0

test.beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/api/save') {
      saved++
      res.writeHead(200).end('{}')
    } else if (req.url === '/leave') {
      res.writeHead(302, { location: 'http://other-host.invalid/' }).end()
    } else {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE)
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
})

test.afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

function environment(): ResolvedEnvironment {
  const { port } = server.address() as AddressInfo
  const check = checkEnvironment(
    blackboxEnvironmentSchema.parse({ name: 'fixture', baseUrl: `http://127.0.0.1:${port}/` }),
    { denyHostPatterns: [] },
  )
  if (!check.ok) throw new Error(check.reasons.join())
  return check.environment
}

test('observes elements, blocks writes in a read-only environment and stops at foreign hosts', async () => {
  const driver = createPlaywrightDriver({ env: { QA_PASSWORD: 'pw-value-123' } })
  try {
    await driver.open(environment())
    const first = await driver.observe()
    expect(first.title).toBe('Fixture')
    const ref = (role: string, name: string) =>
      first.elements.find((e) => e.role === role && e.name === name)?.ref ?? 'missing'

    expect(
      await driver.act({ kind: 'fill', ref: ref('textbox', 'Email'), value: 'qa@example.test' }),
    ).toMatchObject({ ok: true })
    expect(
      await driver.act({
        kind: 'fill',
        ref: ref('textbox', 'Password'),
        value: { secret: 'QA_PASSWORD' },
      }),
    ).toMatchObject({ ok: true })

    expect(await driver.act({ kind: 'click', ref: ref('button', 'Save') })).toMatchObject({
      ok: true,
    })
    const afterSave = await driver.observe()
    expect(saved).toBe(0)
    expect(afterSave.events).toContainEqual(
      expect.objectContaining({ kind: 'blocked', method: 'POST' }),
    )
    expect(afterSave.events).toContainEqual({ kind: 'console', level: 'error', text: 'saving' })
    // The page reacts to the aborted request asynchronously.
    await expect.poll(async () => (await driver.observe()).snapshot).toContain('blocked')
    expect(JSON.stringify(afterSave)).not.toContain('pw-value-123')
    expect(driver.locatorOf(ref('button', 'Save'))).toEqual({
      role: 'button',
      name: 'Save',
      nth: 0,
    })

    const leave = await driver.act({ kind: 'click', ref: ref('link', 'Leave') })
    expect(leave.stop).toBeTruthy()
    expect((await driver.act({ kind: 'reload' })).ok).toBe(false)
  } finally {
    await driver.close()
  }
})
