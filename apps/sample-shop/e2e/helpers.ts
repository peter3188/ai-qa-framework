import { expect, type Page } from '@playwright/test'

/** Opens a page of the SPA and waits until Vue has mounted. */
export async function open(page: Page, path: string) {
  await page.goto(path)
  await expect(page.locator('main[data-hydrated="true"]')).toBeVisible()
}

export async function loginAsDemo(page: Page) {
  await open(page, '/login')
  await page.getByRole('button', { name: '데모 계정으로 로그인' }).click()
  await expect(page.getByTestId('user-name')).toHaveText('데모 사용자님')
}

export async function addToCart(page: Page, productId: number, times = 1) {
  await open(page, `/products/${productId}`)
  for (let i = 0; i < times; i++) {
    const added = page.waitForResponse(
      (r) => r.url().endsWith('/api/cart/items') && r.request().method() === 'POST',
    )
    await page.getByRole('button', { name: '장바구니 담기' }).click()
    expect((await added).status()).toBe(201)
  }
  await expect(page.getByRole('status')).toHaveText('장바구니에 담았습니다')
}
