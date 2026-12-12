/** REQ-001: allowed quantity range (inclusive). */
export const MIN_QUANTITY = 1
export const MAX_QUANTITY = 99

export interface CartItem {
  id: string
  name: string
  /** Price of one unit in KRW. */
  unitPrice: number
  quantity: number
}

export type QuantityError = 'not-integer' | 'below-min' | 'above-max'

export type QuantityResult = { ok: true; value: number } | { ok: false; reason: QuantityError }

export const QUANTITY_ERROR_MESSAGES: Record<QuantityError, string> = {
  'not-integer': '수량은 정수여야 합니다',
  'below-min': `수량은 ${MIN_QUANTITY} 이상이어야 합니다`,
  'above-max': `수량은 ${MAX_QUANTITY} 이하여야 합니다`,
}

/** REQ-001: quantity must be an integer between MIN_QUANTITY and MAX_QUANTITY. */
export function validateQuantity(input: number): QuantityResult {
  if (!Number.isInteger(input)) return { ok: false, reason: 'not-integer' }
  if (input < MIN_QUANTITY) return { ok: false, reason: 'below-min' }
  if (input > MAX_QUANTITY) return { ok: false, reason: 'above-max' }
  return { ok: true, value: input }
}

/** REQ-002: line total = unit price × quantity. */
export function lineTotal(item: CartItem): number {
  return item.unitPrice * item.quantity
}

/** REQ-002: cart total = sum of line totals. */
export function cartTotal(items: readonly CartItem[]): number {
  return items.reduce((sum, item) => sum + lineTotal(item), 0)
}

export function formatKrw(amount: number): string {
  return `${amount.toLocaleString('ko-KR')}원`
}

/** DEMO (not for merge): intentionally untested to show the diff coverage rule. */
export function applyDiscount(total: number, percent: number): number {
  if (percent <= 0) return total
  if (percent >= 100) return 0
  return Math.round(total * (1 - percent / 100))
}
