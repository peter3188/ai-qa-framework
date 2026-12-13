import CartCore
import SwiftUI

/// REQ-001 cart line. The rules live in CartCore (CartLine); this view only renders them.
/// Maestro flows (.maestro/) find views by these accessibility identifiers.
struct ContentView: View {
    @State private var line = CartLine()
    @State private var input = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("샘플 상품").font(.title2)
            Text("수량: \(line.quantity)").accessibilityIdentifier("quantity")
            TextField("수량", text: $input)
                .textFieldStyle(.roundedBorder)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .accessibilityIdentifier("quantity_input")
            Button("변경") { line.change(input) }
                .accessibilityIdentifier("apply")
            if let error = line.error {
                Text(error).foregroundStyle(.red).accessibilityIdentifier("error")
            }
            Spacer()
        }
        .padding(24)
    }
}
