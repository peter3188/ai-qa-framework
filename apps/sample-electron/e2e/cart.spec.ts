import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test'

// REQ-001 on the Electron window. Each test launches the built app (npm run build → dist/).
const main = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'main.js')

let app: ElectronApplication
let page: Page

test.beforeEach(async () => {
  // Linux CI runners cannot use Chromium's setuid sandbox inside the Electron download.
  app = await electron.launch({ args: [...(process.env.CI ? ['--no-sandbox'] : []), main] })
  page = await app.firstWindow()
})

test.afterEach(async () => {
  await app.close()
})

async function change(value: string) {
  await page.getByLabel('수량', { exact: true }).fill(value)
  await page.getByRole('button', { name: '변경' }).click()
}

test('1~99 정수는 수량으로 반영된다', { tag: ['@REQ-001:AC1'] }, async () => {
  await change('99')
  await expect(page.getByText('수량: 99', { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toBeHidden()
})

test('1 미만이면 오류를 표시하고 수량을 유지한다', { tag: ['@REQ-001:AC2'] }, async () => {
  await change('0')
  await expect(page.getByRole('alert')).toHaveText('수량은 1 이상이어야 합니다')
  await expect(page.getByText('수량: 1', { exact: true })).toBeVisible()
})

test('99 초과면 오류를 표시하고 수량을 유지한다', { tag: ['@REQ-001:AC3'] }, async () => {
  await change('100')
  await expect(page.getByRole('alert')).toHaveText('수량은 99 이하여야 합니다')
  await expect(page.getByText('수량: 1', { exact: true })).toBeVisible()
})

test('정수가 아니면 오류를 표시하고 수량을 유지한다', { tag: ['@REQ-001:AC4'] }, async () => {
  await change('1.5')
  await expect(page.getByRole('alert')).toHaveText('수량은 정수여야 합니다')
  await expect(page.getByText('수량: 1', { exact: true })).toBeVisible()
})

test('올바른 값을 다시 입력하면 오류가 사라진다', { tag: ['@REQ-001:AC5'] }, async () => {
  await change('0')
  await expect(page.getByRole('alert')).toBeVisible()
  await change('12')
  await expect(page.getByText('수량: 12', { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toBeHidden()
})
