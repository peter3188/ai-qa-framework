import Foundation

/// REQ-001: allowed quantity range (inclusive). Same rule as apps/sample-app and apps/sample-android.
public let minQuantity = 1
public let maxQuantity = 99

public enum QuantityError: Equatable, Sendable {
    case notInteger
    case belowMin
    case aboveMax

    public var message: String {
        switch self {
        case .notInteger: "수량은 정수여야 합니다"
        case .belowMin: "수량은 \(minQuantity) 이상이어야 합니다"
        case .aboveMax: "수량은 \(maxQuantity) 이하여야 합니다"
        }
    }
}

public enum QuantityResult: Equatable, Sendable {
    case ok(Int)
    case invalid(QuantityError)
}

/// REQ-001 AC1–AC4: the text typed into the quantity field must be an integer from
/// `minQuantity` to `maxQuantity`. `2.0` counts as the integer 2, like a web number input.
public func validateQuantity(_ input: String) -> QuantityResult {
    let text = input.trimmingCharacters(in: .whitespaces)
    // A plain decimal number: optional sign, digits with an optional fraction, optional exponent.
    // `Decimal(string:)` alone is too lenient (it reads `12abc` as 12).
    let number = /[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/
    guard text.wholeMatch(of: number) != nil,
          let value = Decimal(string: text, locale: Locale(identifier: "en_US_POSIX"))
    else { return .invalid(.notInteger) }

    var rounded = Decimal()
    var source = value
    NSDecimalRound(&rounded, &source, 0, .plain)
    guard rounded == value else { return .invalid(.notInteger) }
    if value < Decimal(minQuantity) { return .invalid(.belowMin) }
    if value > Decimal(maxQuantity) { return .invalid(.aboveMax) }
    return .ok(NSDecimalNumber(decimal: value).intValue)
}

/// REQ-001 AC2–AC5: one cart line. An invalid input shows an error and keeps the quantity.
public struct CartLine: Equatable, Sendable {
    public private(set) var quantity: Int
    /// Message to show under the field, or `nil` when the last input was valid.
    public private(set) var error: String?

    public init(quantity: Int = minQuantity) {
        self.quantity = quantity
    }

    public mutating func change(_ input: String) {
        switch validateQuantity(input) {
        case let .ok(value):
            quantity = value
            error = nil
        case let .invalid(reason):
            error = reason.message
        }
    }
}
