import { defineConfig } from 'vitest/config'

// Declared project (qa.config.ts `projects`), not an npm workspace: results go through the JUnit
// and lcov adapters, like the Android and iOS samples. Reports live under build/ so CI's
// workspace globs (*/reports/vitest.json, */coverage/lcov.info) do not count them twice.
export default defineConfig({
  test: {
    name: 'sample-react-native',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    reporters: ['default', 'junit'],
    outputFile: { junit: 'build/junit.xml' },
    coverage: {
      provider: 'v8',
      reportOnFailure: true,
      // The rules only: App.tsx needs a device and is covered by the Maestro flows.
      include: ['src/**/*.ts'],
      reporter: ['text', 'lcov'],
      reportsDirectory: 'build/lcov',
    },
  },
})
