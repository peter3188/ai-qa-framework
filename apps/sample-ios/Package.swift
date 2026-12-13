// swift-tools-version: 6.0
// iOS sample app (SUT) for the AI-QA Framework, docs/multiplatform.md §5.
// CartCore holds the REQ-001 rules; the SwiftUI app in App/ only renders them.
import PackageDescription

let package = Package(
    name: "SampleCart",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "CartCore", targets: ["CartCore"]),
    ],
    targets: [
        .target(name: "CartCore"),
        .testTarget(name: "CartCoreTests", dependencies: ["CartCore"]),
    ]
)
