import { expect, test } from '@playwright/test'
import { addToCart, loginAsDemo, open } from './helpers'

// Every fault is off here (playwright.config.ts): these tests define the correct behaviour that
// the black-box evaluation's faults deviate from.
test.beforeEach(async ({ request }) => {
  expect((await request.post('/api/_test/reset')).ok()).toBe(true)
})

test.describe('REQ-006 login', () => {
  test('a wrong password shows an error', { tag: ['@REQ-006:AC2'] }, async ({ page }) => {
    await open(page, '/login')
    await page.getByLabel('아이디').fill('demo')
    await page.getByLabel('비밀번호').fill('wrong')
    await page.getByRole('button', { name: '로그인', exact: true }).click()
    await expect(page.getByRole('alert')).toHaveText('아이디 또는 비밀번호가 올바르지 않습니다')
    await expect(page.getByTestId('user-name')).toHaveCount(0)
  })

  test(
    'logging in shows the name, logging out locks the order pages',
    { tag: ['@REQ-006:AC1', '@REQ-006:AC3', '@REQ-006:AC4'] },
    async ({ page }) => {
      await open(page, '/login')
      await page.getByLabel('아이디').fill('demo')
      await page.getByLabel('비밀번호').fill('demo1234')
      await page.getByRole('button', { name: '로그인', exact: true }).click()
      await expect(page.getByTestId('user-name')).toHaveText('데모 사용자님')

      await page.getByRole('button', { name: '로그아웃' }).click()
      await page.getByRole('link', { name: '주문 내역' }).click()
      await expect(page).toHaveURL(/\/login\?redirect=(%2F|\/)orders$/)
    },
  )
})

test.describe('REQ-007 products', () => {
  test('search ignores case', { tag: ['@REQ-007:AC1'] }, async ({ page }) => {
    await open(page, '/')
    await page.getByRole('searchbox', { name: '상품 검색' }).fill('apple')
    await page.getByRole('button', { name: '검색' }).click()
    await expect(page.getByTestId('product')).toHaveText(['Apple Pie — 12,000원'])
  })

  test('no result shows a message', { tag: ['@REQ-007:AC4'] }, async ({ page }) => {
    await open(page, '/?q=zzz')
    await expect(page.getByTestId('empty')).toHaveText('검색 결과가 없습니다')
  })

  test(
    'category filter and price sorting',
    { tag: ['@REQ-007:AC2', '@REQ-007:AC3'] },
    async ({ page }) => {
      await open(page, '/')
      await page
        .getByRole('navigation', { name: '카테고리' })
        .getByRole('link', { name: '음료' })
        .click()
      await page.getByRole('link', { name: '낮은 가격순' }).click()
      await expect(page.getByTestId('product').getByRole('link')).toHaveText([
        '우유',
        'Green Tea',
        '오렌지 주스',
      ])
      await page
        .getByRole('navigation', { name: '카테고리' })
        .getByRole('link', { name: '전체' })
        .click()
      await expect(page.getByTestId('product')).toHaveCount(8)
    },
  )

  test('detail page and unknown product', { tag: ['@REQ-007:AC5'] }, async ({ page }) => {
    await open(page, '/')
    await page.getByRole('link', { name: 'Apple Pie' }).click()
    await expect(page.getByRole('heading', { name: 'Apple Pie' })).toBeVisible()
    await expect(page.getByTestId('price')).toHaveText('12,000원')
    await open(page, '/products/999')
    await expect(page.getByRole('alert')).toHaveText('상품을 찾을 수 없습니다')
  })
})

test.describe('REQ-008 cart', () => {
  test(
    'adding, changing and reloading keep the cart',
    { tag: ['@REQ-008:AC1', '@REQ-008:AC2', '@REQ-008:AC3', '@REQ-008:AC5'] },
    async ({ page }) => {
      await addToCart(page, 1, 2)
      await page.getByTestId('nav-cart').click()
      await expect(page.getByTestId('line-quantity')).toHaveText('2개')
      await page.getByTestId('qty-1').fill('5')
      await page.getByRole('button', { name: '변경' }).click()
      await expect(page.getByTestId('line-quantity')).toHaveText('5개')
      await expect(page.getByTestId('subtotal')).toHaveText('15,000원')
      await expect(page.getByTestId('shipping')).toHaveText('3,000원')
      await expect(page.getByTestId('total')).toHaveText('18,000원')

      await page.reload()
      await expect(page.getByTestId('line-quantity')).toHaveText('5개')
    },
  )

  for (const [input, message] of [
    ['0', '수량은 1 이상이어야 합니다'],
    ['100', '수량은 99 이하여야 합니다'],
    ['1.5', '수량은 정수여야 합니다'],
  ] as const) {
    test(
      `an invalid quantity ${input} is refused and kept`,
      { tag: ['@REQ-008:AC2'] },
      async ({ page }) => {
        await addToCart(page, 1)
        await open(page, '/cart')
        await page.getByTestId('qty-1').fill(input)
        await page.getByRole('button', { name: '변경' }).click()
        await expect(page.getByRole('alert')).toHaveText(message)
        await page.reload()
        await expect(page.getByTestId('line-quantity')).toHaveText('1개')
      },
    )
  }

  test('removing a line', { tag: ['@REQ-008:AC4'] }, async ({ page }) => {
    await addToCart(page, 1)
    await addToCart(page, 2)
    await open(page, '/cart')
    await page.getByTestId('line-1').getByRole('button', { name: '삭제' }).click()
    await expect(page.getByTestId('line-label')).toHaveText(['바나나 (2,500원)'])
    await expect(page.getByTestId('subtotal')).toHaveText('2,500원')
  })
})

test.describe('REQ-009 checkout', () => {
  test('missing fields show errors', { tag: ['@REQ-009:AC1'] }, async ({ page }) => {
    await loginAsDemo(page)
    await addToCart(page, 1)
    await open(page, '/checkout')
    await page.getByRole('button', { name: '결제하기' }).click()
    for (const message of [
      '받는 사람을 입력해 주세요',
      '주소를 입력해 주세요',
      '결제 수단을 선택해 주세요',
    ]) {
      await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible()
    }
    await open(page, '/orders')
    await expect(page.getByTestId('order-row')).toHaveCount(2)
  })

  test(
    'coupon, free shipping and one order',
    { tag: ['@REQ-009:AC2', '@REQ-009:AC3', '@REQ-009:AC4'] },
    async ({ page }) => {
      await loginAsDemo(page)
      await addToCart(page, 3, 3)
      await open(page, '/checkout')
      await expect(page.getByTestId('shipping')).toHaveText('0원')
      await page.getByLabel('쿠폰 코드').fill('NOPE')
      await page.getByRole('button', { name: '쿠폰 적용' }).click()
      await expect(page.getByRole('alert')).toHaveText('사용할 수 없는 쿠폰입니다')
      await page.getByLabel('쿠폰 코드').fill('WELCOME10')
      await page.getByRole('button', { name: '쿠폰 적용' }).click()
      await expect(page.getByTestId('discount')).toHaveText('3,600원')
      await page.getByLabel('쿠폰 코드').fill('SAVE3000')
      await page.getByRole('button', { name: '쿠폰 적용' }).click()
      await expect(page.getByTestId('discount')).toHaveText('3,000원')
      await expect(page.getByTestId('total')).toHaveText('33,000원')

      await page.getByLabel('받는 사람').fill('홍길동')
      await page.getByLabel('주소').fill('서울시 중구')
      await page.getByLabel('신용카드').check()
      await page.getByRole('button', { name: '결제하기' }).dblclick()
      await expect(page).toHaveURL(/\/orders\/4$/)
      await expect(page.getByTestId('order-total')).toHaveText('33,000원')
      await open(page, '/orders')
      await expect(page.getByTestId('order-row')).toHaveCount(3)
      await expect(page.getByTestId('nav-cart')).toHaveText('장바구니 (0)')
    },
  )
})

test.describe('REQ-010 orders', () => {
  test(
    'newest first; paid can be cancelled, shipping cannot',
    { tag: ['@REQ-010:AC1', '@REQ-010:AC2', '@REQ-010:AC3'] },
    async ({ page }) => {
      await loginAsDemo(page)
      await open(page, '/orders')
      await expect(page.getByTestId('order-row').getByRole('link')).toHaveText([
        '주문 #3',
        '주문 #2',
      ])
      await page.getByRole('link', { name: '주문 #2' }).click()
      await expect(page.getByRole('heading', { name: '주문 #2' })).toBeVisible()
      await expect(page.getByTestId('order-status')).toHaveText('배송중')
      await expect(page.getByRole('button', { name: '주문 취소' })).toHaveCount(0)

      await open(page, '/orders/3')
      await page.getByRole('button', { name: '주문 취소' }).click()
      await expect(page.getByTestId('order-status')).toHaveText('취소됨')
    },
  )

  test("another user's order is not found", { tag: ['@REQ-010:AC4'] }, async ({ page }) => {
    await loginAsDemo(page)
    await open(page, '/orders/1')
    await expect(page.getByRole('alert')).toHaveText('주문을 찾을 수 없습니다')
  })
})

test('the footer guide links work', async ({ page }) => {
  await open(page, '/')
  await page.getByRole('link', { name: '배송 안내' }).click()
  await expect(page.getByRole('heading', { name: '배송 안내' })).toBeVisible()
})
