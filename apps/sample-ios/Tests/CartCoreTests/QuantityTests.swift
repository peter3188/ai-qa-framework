import Testing
@testable import CartCore

// REQ-001. Expected values come from requirements/REQ-001.md, not from the implementation.
// Display names carry `[REQ-001:ACn]`, function names the identifier form `REQ_001_ACn`
// (docs/multiplatform.md §4.2): the traceability matrix reads either from the JUnit XML.

@Test("[REQ-001:AC1] 경계값 1과 99는 허용한다")
func REQ_001_AC1_accepts_the_bounds_1_and_99() {
    #expect(validateQuantity("1") == .ok(1))
    #expect(validateQuantity("99") == .ok(99))
}

@Test("[REQ-001:AC1] 범위 안의 값은 허용한다")
func REQ_001_AC1_accepts_a_value_inside_the_range() {
    #expect(validateQuantity("50") == .ok(50))
    #expect(validateQuantity(" 7 ") == .ok(7))
    #expect(validateQuantity("2.0") == .ok(2))
}

@Test("[REQ-001:AC2] 1 미만은 거부한다")
func REQ_001_AC2_rejects_values_below_1() {
    #expect(validateQuantity("0") == .invalid(.belowMin))
    #expect(validateQuantity("-5") == .invalid(.belowMin))
    #expect(QuantityError.belowMin.message == "수량은 1 이상이어야 합니다")
}

@Test("[REQ-001:AC3] 99 초과는 거부한다")
func REQ_001_AC3_rejects_values_above_99() {
    #expect(validateQuantity("100") == .invalid(.aboveMax))
    #expect(validateQuantity("99999999999999999999") == .invalid(.aboveMax))
    #expect(QuantityError.aboveMax.message == "수량은 99 이하여야 합니다")
}

@Test("[REQ-001:AC4] 정수가 아니면 거부한다", arguments: ["1.5", "abc", "", "  ", "1e-1", "12abc"])
func REQ_001_AC4_rejects_values_that_are_not_integers(input: String) {
    #expect(validateQuantity(input) == .invalid(.notInteger))
}

@Test("[REQ-001:AC4] 정수 오류 문구")
func REQ_001_AC4_message() {
    #expect(QuantityError.notInteger.message == "수량은 정수여야 합니다")
}

private func keepsQuantity(_ input: String, _ error: QuantityError) {
    var line = CartLine(quantity: 3)
    line.change(input)
    #expect(line.quantity == 3)
    #expect(line.error == error.message)
}

@Test("[REQ-001:AC2] 1 미만이면 수량을 유지하고 오류를 표시한다")
func REQ_001_AC2_below_1_keeps_the_quantity_and_shows_the_error() {
    keepsQuantity("0", .belowMin)
}

@Test("[REQ-001:AC3] 99 초과면 수량을 유지하고 오류를 표시한다")
func REQ_001_AC3_above_99_keeps_the_quantity_and_shows_the_error() {
    keepsQuantity("100", .aboveMax)
}

@Test("[REQ-001:AC4] 정수가 아니면 수량을 유지하고 오류를 표시한다")
func REQ_001_AC4_a_non_integer_keeps_the_quantity_and_shows_the_error() {
    keepsQuantity("1.5", .notInteger)
}

@Test("[REQ-001:AC5] 올바른 값을 다시 입력하면 오류가 사라진다")
func REQ_001_AC5_a_valid_value_clears_the_error() {
    var line = CartLine()
    line.change("0")
    #expect(line.error == QuantityError.belowMin.message)
    line.change("12")
    #expect(line.quantity == 12)
    #expect(line.error == nil)
}
