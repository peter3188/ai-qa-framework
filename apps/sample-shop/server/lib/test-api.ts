/** The test API exists only when the shop was started with SHOP_TEST_API=1. */
export function testApiOnly(): void {
  if (process.env.SHOP_TEST_API !== '1')
    throw createError({ statusCode: 404, message: 'Not Found' })
}
