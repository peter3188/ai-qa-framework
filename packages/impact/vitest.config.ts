import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: 'impact',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Fixture projects contain their own *.test.ts files; they are data, not tests.
    exclude: ['test/fixtures/**', '**/node_modules/**'],
    reporters: ['default', 'json'],
    outputFile: { json: 'reports/vitest.json' },
    coverage: {
      provider: 'v8',
      // Keep coverage when tests fail, so the Quality Gate can still measure diff coverage.
      reportOnFailure: true,
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts'],
      reporter: ['text', 'json-summary', 'lcov'],
    },
  },
})
