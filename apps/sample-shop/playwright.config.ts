import { defineConfig, devices } from '@playwright/test'

const PORT = Number(process.env.SHOP_PORT ?? 3200)
const isCI = Boolean(process.env.CI)

// The shop's own E2E tests, with every fault off. SHOP_TEST_API=1 enables the reset API.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: [
    ['list'],
    ['json', { outputFile: 'reports/e2e.json' }],
    ...(isCI ? ([['junit', { outputFile: 'reports/e2e-junit.xml' }]] as const) : []),
  ],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run build && npm run start',
    url: `http://localhost:${PORT}/api/session`,
    reuseExistingServer: !isCI,
    timeout: 180_000,
    env: { PORT: String(PORT), SHOP_TEST_API: '1', SHOP_FAULTS: '' },
  },
})
