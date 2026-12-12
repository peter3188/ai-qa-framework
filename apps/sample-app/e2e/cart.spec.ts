import { expect, test } from '@playwright/test'

test.describe('cart', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('main[data-hydrated="true"]')).toBeVisible()
    await expect(page.getByTestId('cart-total')).toHaveText('5,000원')
  })

  test(
    'updates the total when a valid quantity is entered',
    { tag: ['@REQ-001:AC1', '@REQ-002:AC2', '@REQ-005:AC2'] },
    async ({ page }) => {
      const qty = page.getByTestId('qty-apple')
      await qty.fill('3')
      await qty.blur()

      await expect(page.getByTestId('line-total-apple')).toHaveText('3,000원')
      await expect(page.getByTestId('cart-total')).toHaveText('6,000원')
      await expect(page.getByTestId('cart-error')).toHaveCount(0)
    },
  )

  test(
    'shows an error and keeps the total for an out-of-range quantity',
    { tag: ['@REQ-001:AC3', '@REQ-005:AC1'] },
    async ({ page }) => {
      const qty = page.getByTestId('qty-apple')
      await qty.fill('100')
      await qty.blur()

      await expect(page.getByRole('alert')).toHaveText('수량은 99 이하여야 합니다')
      await expect(page.getByTestId('cart-total')).toHaveText('5,000원')
    },
  )

  // Incident regression test (incidents/INC-2026-002.md). Never delete or skip.
  test(
    'removes the error message once a valid quantity is entered',
    { tag: ['@INC-2026-002', '@REQ-001:AC5'] },
    async ({ page }) => {
      const qty = page.getByTestId('qty-apple')
      await qty.fill('0')
      await qty.blur()
      await expect(page.getByRole('alert')).toHaveText('수량은 1 이상이어야 합니다')

      await qty.fill('3')
      await qty.blur()
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(page.getByTestId('cart-total')).toHaveText('6,000원')
    },
  )
})
