// REQ-008 AC2: the cart quantity rule (the same rule as REQ-001 of the sample cart app).

export const MIN_QUANTITY = 1
export const MAX_QUANTITY = 99

export const QUANTITY_MESSAGES = {
  'below-min': `수량은 ${MIN_QUANTITY} 이상이어야 합니다`,
  'above-max': `수량은 ${MAX_QUANTITY} 이하여야 합니다`,
  'not-integer': '수량은 정수여야 합니다',
} as const

export type QuantityError = keyof typeof QUANTITY_MESSAGES

export type QuantityResult = { ok: true; value: number } | { ok: false; error: QuantityError }

/** Text from the quantity field, or a number from an API body. Blank text is not an integer. */
export function validateQuantity(input: string | number): QuantityResult {
  const value = typeof input === 'number' ? input : input.trim() === '' ? Number.NaN : Number(input)
  if (!Number.isInteger(value)) return { ok: false, error: 'not-integer' }
  if (value < MIN_QUANTITY) return { ok: false, error: 'below-min' }
  if (value > MAX_QUANTITY) return { ok: false, error: 'above-max' }
  return { ok: true, value }
}
