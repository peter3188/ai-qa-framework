import { defineVitestConfig } from '@nuxt/test-utils/config'

export default defineVitestConfig({
  test: {
    name: 'sample-app',
    environment: 'nuxt',
    include: ['test/**/*.test.ts'],
    // JSON results feed `qa trace` (requirements traceability).
    reporters: ['default', 'json'],
    outputFile: { json: 'reports/vitest.json' },
    coverage: {
      provider: 'v8',
      // Keep coverage when tests fail, so the Quality Gate can still measure diff coverage.
      reportOnFailure: true,
      include: ['app/**/*.{ts,vue}'],
      reporter: ['text', 'json-summary', 'lcov'],
    },
  },
})
