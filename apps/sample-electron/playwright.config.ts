import { defineConfig } from '@playwright/test'

const isCI = Boolean(process.env.CI)

// Electron E2E: the specs launch the built app (dist/main.js) with Playwright's `_electron`.
// No browser project and no web server; `npm run test:e2e` builds first and adds xvfb on Linux CI.
export default defineConfig({
  testDir: './e2e',
  // One Electron instance at a time: each test launches its own app.
  workers: 1,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: [
    ['list'],
    ['json', { outputFile: 'reports/e2e.json' }],
    ...(isCI
      ? ([
          ['html', { open: 'never' }],
          ['junit', { outputFile: 'reports/e2e-junit.xml' }],
        ] as const)
      : []),
  ],
  use: { trace: 'retain-on-failure' },
})
