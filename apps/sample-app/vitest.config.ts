import { defineVitestConfig } from '@nuxt/test-utils/config'

export default defineVitestConfig({
  test: {
    name: 'sample-app',
    environment: 'nuxt',
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['app/**/*.{ts,vue}'],
      reporter: ['text', 'json-summary', 'lcov'],
    },
  },
})
