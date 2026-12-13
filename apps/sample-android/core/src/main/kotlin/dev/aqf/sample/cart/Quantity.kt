package dev.aqf.sample.cart

import java.math.BigDecimal

/** REQ-001: allowed quantity range (inclusive). Same rule as apps/sample-app/app/utils/cart.ts. */
const val MIN_QUANTITY = 1
const val MAX_QUANTITY = 99

enum class QuantityError(val message: String) {
    NOT_INTEGER("수량은 정수여야 합니다"),
    BELOW_MIN("수량은 $MIN_QUANTITY 이상이어야 합니다"),
    ABOVE_MAX("수량은 $MAX_QUANTITY 이하여야 합니다"),
}

sealed interface QuantityResult {
    data class Ok(val value: Int) : QuantityResult

    data class Invalid(val error: QuantityError) : QuantityResult
}

/**
 * REQ-001 AC1–AC4: the text typed into the quantity field must be an integer from
 * [MIN_QUANTITY] to [MAX_QUANTITY]. `2.0` counts as the integer 2, like a web number input.
 */
fun validateQuantity(input: String): QuantityResult {
    val number = input.trim().toBigDecimalOrNull() ?: return QuantityResult.Invalid(QuantityError.NOT_INTEGER)
    val integer =
        try {
            number.toBigIntegerExact()
        } catch (_: ArithmeticException) {
            return QuantityResult.Invalid(QuantityError.NOT_INTEGER)
        }
    return when {
        integer < MIN_QUANTITY.toBigInteger() -> QuantityResult.Invalid(QuantityError.BELOW_MIN)
        integer > MAX_QUANTITY.toBigInteger() -> QuantityResult.Invalid(QuantityError.ABOVE_MAX)
        else -> QuantityResult.Ok(integer.toInt())
    }
}

private fun String.toBigDecimalOrNull(): BigDecimal? =
    if (isEmpty()) null else runCatching { BigDecimal(this) }.getOrNull()

/** REQ-001 AC2–AC5: one cart line. An invalid input shows an error and keeps the quantity. */
class CartLine(quantity: Int = MIN_QUANTITY) {
    var quantity: Int = quantity
        private set

    /** Message to show under the field, or `null` when the last input was valid. */
    var error: String? = null
        private set

    fun change(input: String) {
        when (val result = validateQuantity(input)) {
            is QuantityResult.Ok -> {
                quantity = result.value
                error = null
            }
            is QuantityResult.Invalid -> error = result.error.message
        }
    }
}
