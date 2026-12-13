import { matchesGlob } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createSwiftPackageGraphReader,
  parseSwiftPackage,
  readSwiftPackageGraph,
  selectModules,
} from '../src/index.ts'

const MANIFEST = `// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "SampleCart",
  platforms: [.iOS(.v17), .macOS(.v14)],
  products: [
    .library(name: "CartCore", targets: ["CartCore"]),
    .plugin(name: "Lint", targets: ["Lint"]),
  ],
  dependencies: [.package(url: "https://example.com/x.git", from: "1.0.0")],
  targets: [
    .target(name: "CartCore"),
    // .target(name: "Old"),
    .target(
      name: "CartUI",
      dependencies: [
        "CartCore",
        .product(name: "X", package: "x"),
        .target(name: "Format", condition: .when(platforms: [.iOS])),
      ],
      path: "UI/Sources/"
    ),
    .target(name: "Format", dependencies: [.byName(name: "CartCore")]),
    .testTarget(name: "CartCoreTests", dependencies: ["CartCore"]),
    .plugin(name: "Lint", capability: .buildTool()),
  ]
)
`

describe('parseSwiftPackage', () => {
  it('reads targets, default and custom folders, and target dependencies', () => {
    expect(parseSwiftPackage(MANIFEST)).toEqual([
      { name: 'CartCore', kind: 'target', dir: 'Sources/CartCore', dependencies: [] },
      { name: 'CartUI', kind: 'target', dir: 'UI/Sources', dependencies: ['CartCore', 'Format'] },
      { name: 'Format', kind: 'target', dir: 'Sources/Format', dependencies: ['CartCore'] },
      {
        name: 'CartCoreTests',
        kind: 'testTarget',
        dir: 'Tests/CartCoreTests',
        dependencies: ['CartCore'],
      },
      { name: 'Lint', kind: 'plugin', dir: 'Plugins/Lint', dependencies: [] },
    ])
  })

  it('throws on what it cannot read for certain (fail-safe: whole project)', () => {
    for (const manifest of [
      'let n = "A"\nlet package = Package(name: "P", targets: [.target(name: n)])',
      'let package = Package(name: "P", targets: [.target(name: "A", dependencies: deps)])',
      'let package = Package(name: "P", targets: [.target(name: "A", dependencies: [shared])])',
      'let package = Package(name: "P", targets: names.map { .target(name: $0) })',
      'let package = Package(name: "P", targets: [.target(name: "A"), .target(name: "A")])',
      'let package = Package(name: "P", targets: [.target(name: "A"',
    ]) {
      expect(() => parseSwiftPackage(manifest), manifest).toThrow(/Package\.swift/)
    }
  })
})

describe('readSwiftPackageGraph', () => {
  it('keeps only dependencies on targets of this package and lists the build files', async () => {
    const manifest = `let package = Package(name: "P", targets: [
      .target(name: "A", dependencies: ["SomeProduct"]),
      .testTarget(name: "ATests", dependencies: ["A"]),
    ])`
    const graph = await readSwiftPackageGraph('/x', async () => manifest)
    expect(graph.modules).toEqual([
      { path: 'A', dir: 'Sources/A', dependsOn: [] },
      { path: 'ATests', dir: 'Tests/ATests', dependsOn: ['A'] },
    ])
    expect(graph.buildFiles).toContain('Package.swift')
    expect(graph.buildFiles).toContain('Package.resolved')
  })

  it('selects a changed target and its dependents; a test-only change selects the test target', async () => {
    const graph = await readSwiftPackageGraph('/x', async () => MANIFEST)
    const select = (path: string) => selectModules(graph, [{ path }], ['Tests/**'], matchesGlob)
    expect(select('Sources/CartCore/Quantity.swift')).toEqual({
      all: false,
      modules: ['CartCore', 'CartCoreTests', 'CartUI', 'Format'],
    })
    expect(select('Tests/CartCoreTests/QuantityTests.swift')).toEqual({
      all: false,
      modules: ['CartCoreTests'],
    })
    expect(select('Package.swift')).toEqual({
      all: true,
      reason: 'Package.swift: build configuration',
    })
    expect(select('App/Sources/ContentView.swift')).toEqual({
      all: true,
      reason: 'App/Sources/ContentView.swift: outside every module',
    })
  })

  it('is exposed as a swiftpm ModuleGraphReader', () => {
    expect(createSwiftPackageGraphReader().kind).toBe('swiftpm')
  })
})
