import { defineConfig } from '@playwright/test'

const PORT = 3100

// `qa explore run` end to end (track B1 DoD): the real driver explores the built sample app.
export default defineConfig({
  testDir: './e2e',
  forbidOnly: Boolean(process.env.CI),
  timeout: 180_000,
  reporter: [['list'], ['json', { outputFile: 'reports/e2e.json' }]],
  projects: [{ name: 'chromium' }],
  webServer: {
    command: `cd ../.. && npm run build --workspace @aqf/sample-app && PORT=${PORT} npm run preview --workspace @aqf/sample-app`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
  },
})
