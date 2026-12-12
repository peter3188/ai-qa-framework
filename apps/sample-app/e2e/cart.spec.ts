import { expect, test } from '@playwright/test'

test.describe('cart', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('main[data-hydrated="true"]')).toBeVisible()
    await expect(page.getByTestId('cart-total')).toHaveText('5,000원')
  })

  test(
    'updates the total when a valid quantity is entered',
    { tag: ['@REQ-001', '@REQ-002'] },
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
    { tag: '@REQ-001' },
    async ({ page }) => {
      const qty = page.getByTestId('qty-apple')
      await qty.fill('100')
      await qty.blur()

      await expect(page.getByRole('alert')).toHaveText('수량은 99 이하여야 합니다')
      await expect(page.getByTestId('cart-total')).toHaveText('5,000원')
    },
  )
})
