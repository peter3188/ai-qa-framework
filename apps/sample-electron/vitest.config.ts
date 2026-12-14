import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: 'sample-electron',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // JSON results feed `qa trace` (requirements traceability).
    reporters: ['default', 'json'],
    outputFile: { json: 'reports/vitest.json' },
    coverage: {
      provider: 'v8',
      // Keep coverage when tests fail, so the Quality Gate can still measure diff coverage.
      reportOnFailure: true,
      // The rules only: main.ts and renderer.ts need Electron and a DOM and are covered by the
      // Playwright Electron tests (e2e/), like the mobile samples' UI code.
      include: ['src/quantity.ts'],
      reporter: ['text', 'json-summary', 'lcov'],
    },
  },
})
