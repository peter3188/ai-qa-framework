// AI-QA Framework settings. Defaults and their rationale: docs/qa-strategy.md §5.1.
// Changing a Quality Gate threshold needs its own PR that also updates that document.
import { defineQaConfig } from '@aqf/core'

export default defineQaConfig({
  // Non-npm sample apps (docs/multiplatform.md). CI runs each with `qa run --platform <name>`.
  projects: [
    {
      dir: 'apps/sample-android',
      platform: 'android',
      commands: {
        unit: './gradlew --no-daemon {modules}',
        e2e: 'mkdir -p build/maestro && maestro test --format junit --output build/maestro/report.xml .maestro/',
        mutation: './gradlew --no-daemon {modules}',
      },
      tests: ['core/src/test/**', '.maestro/**'],
      // Module-level selection (docs/multiplatform.md §4.3): a change in :core also runs :app's E2E.
      modules: {
        graph: 'gradle',
        tasks: { ':core': { unit: ':core:test :core:jacocoTestReport', mutation: ':core:pitest' } },
        triggers: { e2e: [':app'] },
      },
      reports: {
        unit: [{ format: 'junit', path: 'core/build/test-results/test/*.xml', tool: 'gradle' }],
        e2e: [{ format: 'junit', path: 'build/maestro/report.xml', tool: 'maestro' }],
        coverage: [
          {
            format: 'jacoco',
            path: 'core/build/reports/jacoco/test/jacocoTestReport.xml',
            sourceRoot: 'core/src/main/kotlin',
          },
        ],
        mutation: [
          {
            format: 'pit',
            path: 'core/build/reports/pitest/mutations.xml',
            sourceRoot: 'core/src/main/kotlin',
          },
        ],
      },
    },
  ],
  // Track B evaluation target (docs/blackbox-qa.md §10): apps/sample-shop with SHOP_TEST_API=1,
  // started by .github/workflows/explore.yml. Mutable because every run resets the shop.
  blackbox: {
    environments: [
      {
        name: 'sample-shop',
        baseUrl: 'http://localhost:3200/',
        dataPolicy: 'mutable',
        resetCommand: 'node apps/sample-shop/scripts/shop.mjs reset',
      },
    ],
  },
})
