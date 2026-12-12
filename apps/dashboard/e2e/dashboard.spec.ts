import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { INDEX, RUNS, snapshotOf } from '../test/fixtures/data'

// The dashboard reads data/*.json at runtime; serve the fixtures instead of CI data.
async function serve(page: Page, index: unknown = INDEX) {
  await page.route('**/data/index.json', (route) => route.fulfill({ json: index }))
  await page.route('**/data/runs/*.json', (route) => {
    const id = decodeURIComponent(
      route
        .request()
        .url()
        .split('/')
        .pop()
        ?.replace(/\.json$/, '') ?? '',
    )
    const run = Object.values(RUNS).find((r) => r.id === id)
    return run ? route.fulfill({ json: snapshotOf(run) }) : route.fulfill({ status: 404 })
  })
}

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([])
}

test.describe('dashboard', () => {
  test('shows the latest main run and switches to another run', async ({ page }) => {
    await serve(page)
    await page.goto('/')

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('QA 대시보드')
    await expect(page.locator('.run-meta')).toContainText('main')
    await expect(page.getByTestId('gate-rules').getByRole('listitem')).toHaveCount(3)
    await expect(page.locator('#trend figure')).toHaveCount(4)

    await page.getByLabel('실행').selectOption(RUNS.pr.id)
    await expect(page).toHaveURL(new RegExp(`\\?run=${RUNS.pr.id}$`))
    await expect(page.locator('.run-meta')).toContainText('PR #12')
    await expect(page.locator('.callout')).toHaveText('실패 규칙: G2, G5')
  })

  test('opens a linked run and lists incidents with their regression tests', async ({ page }) => {
    await serve(page)
    await page.goto(`/?run=${RUNS.olderMain.id}`)

    await expect(page.getByLabel('실행')).toHaveValue(RUNS.olderMain.id)
    const incidents = page.getByTestId('incidents').getByRole('listitem')
    const [first, second] = snapshotOf(RUNS.olderMain).incidents
    await expect(incidents.nth(0)).toContainText(first?.id ?? '?')
    await expect(incidents.nth(0)).toContainText('해결됨')
    await expect(incidents.nth(1)).toContainText(second?.id ?? '?')
    await expect(incidents.nth(1)).toContainText('회귀 테스트 없음')
  })

  test('explains the empty state before the first CI run', async ({ page }) => {
    await page.route('**/data/index.json', (route) => route.fulfill({ status: 404 }))
    await page.goto('/')
    await expect(page.getByTestId('empty')).toBeVisible()
  })

  test('meets WCAG 2.1 AA on desktop', async ({ page }) => {
    await serve(page)
    await page.goto('/')
    await expect(page.getByTestId('gate-rules')).toBeVisible()
    await expectAccessible(page)
  })

  test('meets WCAG 2.1 AA on a phone in dark mode', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await serve(page)
    await page.goto(`/?run=${RUNS.pr.id}`)
    await expect(page.locator('.callout')).toBeVisible()
    await expectAccessible(page)
    // Nothing overflows the narrow screen horizontally.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
  })
})
