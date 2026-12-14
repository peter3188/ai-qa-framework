/** REQ-001: allowed quantity range (inclusive). Same rule as the web, Android, iOS and Electron samples. */
export const MIN_QUANTITY = 1
export const MAX_QUANTITY = 99

export const QUANTITY_ERRORS = {
  notInteger: '수량은 정수여야 합니다',
  belowMin: `수량은 ${MIN_QUANTITY} 이상이어야 합니다`,
  aboveMax: `수량은 ${MAX_QUANTITY} 이하여야 합니다`,
} as const

export type QuantityError = keyof typeof QUANTITY_ERRORS

export type QuantityResult = { ok: true; value: number } | { ok: false; error: QuantityError }

/** A decimal number as typed into a text field (`7`, `-5`, `1.5`, `.5`, `1e2`). */
const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i

/**
 * REQ-001 AC1–AC4: the text typed into the quantity field must be an integer from MIN_QUANTITY to
 * MAX_QUANTITY. `2.0` counts as the integer 2, like a web number input.
 */
export function validateQuantity(input: string): QuantityResult {
  const text = input.trim()
  const value = NUMBER.test(text) ? Number(text) : Number.NaN
  if (!Number.isInteger(value)) return { ok: false, error: 'notInteger' }
  if (value < MIN_QUANTITY) return { ok: false, error: 'belowMin' }
  if (value > MAX_QUANTITY) return { ok: false, error: 'aboveMax' }
  return { ok: true, value }
}

/** REQ-001 AC2–AC5: one cart line. An invalid input shows an error and keeps the quantity. */
export class CartLine {
  #quantity: number
  #error: string | null = null

  constructor(quantity: number = MIN_QUANTITY) {
    this.#quantity = quantity
  }

  get quantity(): number {
    return this.#quantity
  }

  /** Message to show under the field, or `null` when the last input was valid. */
  get error(): string | null {
    return this.#error
  }

  change(input: string): void {
    const result = validateQuantity(input)
    if (result.ok) {
      this.#quantity = result.value
      this.#error = null
    } else {
      this.#error = QUANTITY_ERRORS[result.error]
    }
  }
}
