import { defineConfig } from 'vitest/config'

// Unit tests of the shop's rules (shared/) and server logic (server/lib/). Pages are covered by
// the Playwright tests in e2e/.
export default defineConfig({
  test: {
    name: 'sample-shop',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    reporters: ['default', 'json'],
    outputFile: { json: 'reports/vitest.json' },
    coverage: {
      provider: 'v8',
      reportOnFailure: true,
      include: ['shared/**/*.ts', 'server/lib/store.ts', 'server/lib/faults.ts'],
      reporter: ['text', 'json-summary', 'lcov'],
    },
  },
})
