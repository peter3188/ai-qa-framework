package dev.aqf.sample.cart

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test

/**
 * REQ-001. Method names carry the trace id `REQ_001_ACn` (docs/multiplatform.md §4.2): the JVM
 * does not allow `[REQ-001]` in a method name, and Gradle's JUnit XML reports the method name.
 * Expected values come from requirements/REQ-001.md, not from the implementation.
 */
class QuantityTest {
    private fun invalid(error: QuantityError) = QuantityResult.Invalid(error)

    @Test
    fun REQ_001_AC1_accepts_the_bounds_1_and_99() {
        assertEquals(QuantityResult.Ok(1), validateQuantity("1"))
        assertEquals(QuantityResult.Ok(99), validateQuantity("99"))
    }

    @Test
    fun REQ_001_AC1_accepts_a_value_inside_the_range() {
        assertEquals(QuantityResult.Ok(50), validateQuantity("50"))
        assertEquals(QuantityResult.Ok(7), validateQuantity(" 7 "))
        assertEquals(QuantityResult.Ok(2), validateQuantity("2.0"))
    }

    @Test
    fun REQ_001_AC2_rejects_values_below_1() {
        assertEquals(invalid(QuantityError.BELOW_MIN), validateQuantity("0"))
        assertEquals(invalid(QuantityError.BELOW_MIN), validateQuantity("-5"))
        assertEquals("수량은 1 이상이어야 합니다", QuantityError.BELOW_MIN.message)
    }

    @Test
    fun REQ_001_AC3_rejects_values_above_99() {
        assertEquals(invalid(QuantityError.ABOVE_MAX), validateQuantity("100"))
        assertEquals(invalid(QuantityError.ABOVE_MAX), validateQuantity("99999999999999999999"))
        assertEquals("수량은 99 이하여야 합니다", QuantityError.ABOVE_MAX.message)
    }

    @Test
    fun REQ_001_AC4_rejects_values_that_are_not_integers() {
        for (input in listOf("1.5", "abc", "", "  ", "1e-1")) {
            assertEquals(invalid(QuantityError.NOT_INTEGER), validateQuantity(input), input)
        }
        assertEquals("수량은 정수여야 합니다", QuantityError.NOT_INTEGER.message)
    }

    private fun assertKeepsQuantity(input: String, error: QuantityError) {
        val line = CartLine(quantity = 3)
        line.change(input)
        assertEquals(3, line.quantity)
        assertEquals(error.message, line.error)
    }

    @Test
    fun REQ_001_AC2_below_1_keeps_the_quantity_and_shows_the_error() =
        assertKeepsQuantity("0", QuantityError.BELOW_MIN)

    @Test
    fun REQ_001_AC3_above_99_keeps_the_quantity_and_shows_the_error() =
        assertKeepsQuantity("100", QuantityError.ABOVE_MAX)

    @Test
    fun REQ_001_AC4_a_non_integer_keeps_the_quantity_and_shows_the_error() =
        assertKeepsQuantity("1.5", QuantityError.NOT_INTEGER)

    @Test
    fun REQ_001_AC5_a_valid_value_clears_the_error() {
        val line = CartLine()
        line.change("0")
        assertEquals(QuantityError.BELOW_MIN.message, line.error)
        line.change("12")
        assertEquals(12, line.quantity)
        assertNull(line.error)
    }
}
