// AI-QA Framework settings. Defaults and their rationale: docs/qa-strategy.md §5.1.
// Changing a Quality Gate threshold needs its own PR that also updates that document.
import { defineQaConfig, impactConfigSchema } from '@aqf/core'

export default defineQaConfig({
  impact: {
    // evals/coverage-lab is a black-box fixture (a made-up app + scorer), run and scored by
    // coverage-lab.yml — not unit-tested code. It selects no tests and G5 asks no coverage of it.
    ignore: [...impactConfigSchema.parse({}).ignore, 'evals/coverage-lab/**'],
  },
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
    {
      dir: 'apps/sample-ios',
      platform: 'ios',
      commands: {
        unit: 'sh scripts/unit.sh',
        e2e: 'sh scripts/e2e.sh',
      },
      tests: ['Tests/**', '.maestro/**'],
      // SwiftPM targets (docs/multiplatform.md §4.3): a test-only change skips the simulator E2E.
      // App/ is outside every target, so a change there runs both (fail-safe).
      modules: {
        graph: 'swiftpm',
        triggers: { unit: ['CartCore', 'CartCoreTests'], e2e: ['CartCore'] },
      },
      reports: {
        unit: [{ format: 'junit', path: 'build/reports/*.xml', tool: 'swift' }],
        e2e: [{ format: 'junit', path: 'build/maestro/report.xml', tool: 'maestro' }],
        coverage: [{ format: 'lcov', path: 'build/reports/lcov.info' }],
      },
    },
    {
      // Expo app with its own package.json/lockfile (not an npm workspace, so React Native does
      // not enter every job's `npm ci`). Rules: Vitest + Stryker; screen: Maestro on an Android
      // emulator with a release APK built without EAS (scripts/build-android.sh, Phase 14c).
      dir: 'apps/sample-react-native',
      platform: 'react-native',
      commands: {
        unit: 'npm ci --no-audit --no-fund && npm run typecheck && npm run test:unit',
        // Runs on an emulator with the release APK installed (.github/actions/android-e2e).
        e2e: 'mkdir -p build/maestro && maestro test --format junit --output build/maestro/report.xml .maestro/',
        mutation: 'npm ci --no-audit --no-fund && npm run test:mutation',
      },
      tests: ['test/**', '.maestro/**'],
      reports: {
        unit: [{ format: 'junit', path: 'build/junit.xml', tool: 'vitest' }],
        e2e: [{ format: 'junit', path: 'build/maestro/report.xml', tool: 'maestro' }],
        coverage: [{ format: 'lcov', path: 'build/lcov/lcov.info' }],
        mutation: [{ format: 'stryker', path: 'build/stryker/mutation.json' }],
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
        // `qa explore promote` writes regression specs next to the shop's own e2e tests.
        regressionDir: 'apps/sample-shop/e2e/blackbox',
      },
    ],
  },
})
