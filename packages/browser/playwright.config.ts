import { defineConfig } from '@playwright/test'

// Real-browser checks of the driver (unit tests use fakes). No webServer: each spec serves its
// own fixture pages from a local Node HTTP server.
export default defineConfig({
  testDir: './e2e',
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list'], ['json', { outputFile: 'reports/e2e.json' }]],
  projects: [{ name: 'chromium' }],
})
