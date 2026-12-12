import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: 'cli',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // JSON results feed `qa trace` (requirements traceability).
    reporters: ['default', 'json'],
    outputFile: { json: 'reports/vitest.json' },
    coverage: {
      provider: 'v8',
      // Keep coverage when tests fail, so the Quality Gate can still measure diff coverage.
      reportOnFailure: true,
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts', 'src/main.ts'],
      reporter: ['text', 'json-summary', 'lcov'],
    },
  },
})
