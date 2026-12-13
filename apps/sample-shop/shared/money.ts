// REQ-008 AC3 (totals), REQ-009 AC2–AC3 (shipping fee, coupons).

/** `12000` → `12,000원` (REQ-008 AC3). */
export function formatWon(amount: number): string {
  return `${amount.toLocaleString('ko-KR')}원`
}

export const FREE_SHIPPING_FROM = 30_000
export const SHIPPING_FEE = 3_000

/** REQ-009 AC2: 3,000원 below 30,000원 of goods, free from 30,000원. An empty order ships free. */
export function shippingFee(subtotal: number): number {
  return subtotal === 0 || subtotal >= FREE_SHIPPING_FROM ? 0 : SHIPPING_FEE
}

export interface Coupon {
  code: string
  label: string
  /** Discount for this subtotal; 0 when the coupon does not apply. */
  discount(subtotal: number): number
}

/** REQ-009 AC3: the two coupons of the shop. Codes are matched exactly. */
export const COUPONS: readonly Coupon[] = [
  {
    code: 'WELCOME10',
    label: '10% 할인 (최대 5,000원)',
    discount: (subtotal) => Math.min(Math.floor(subtotal / 10), 5_000),
  },
  {
    code: 'SAVE3000',
    label: '3,000원 할인 (20,000원 이상)',
    discount: (subtotal) => (subtotal >= 20_000 ? 3_000 : 0),
  },
]

export function findCoupon(code: string): Coupon | undefined {
  return COUPONS.find((c) => c.code === code.trim())
}

export interface LinePrice {
  price: number
  quantity: number
}

export interface PriceBreakdown {
  subtotal: number
  discount: number
  shipping: number
  total: number
}

/**
 * REQ-008 AC3 + REQ-009 AC2–AC3: shipping is charged on the goods before discount, and the
 * discount never exceeds the goods. The shop applies one coupon; the list only exists so a
 * faulty caller (fault F14) can stack them.
 */
export function priceOrder(
  lines: readonly LinePrice[],
  coupons: readonly Coupon[] = [],
): PriceBreakdown {
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0)
  const discount = Math.min(
    coupons.reduce((sum, coupon) => sum + coupon.discount(subtotal), 0),
    subtotal,
  )
  const shipping = shippingFee(subtotal)
  return { subtotal, discount, shipping, total: subtotal - discount + shipping }
}
