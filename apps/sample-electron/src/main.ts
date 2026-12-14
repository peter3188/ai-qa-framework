// Electron main process: one window that shows the REQ-001 cart line (src/renderer.ts).
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow } from 'electron'

const here = dirname(fileURLToPath(import.meta.url))

function createWindow(): void {
  const window = new BrowserWindow({
    width: 480,
    height: 360,
    title: 'AQF Sample Cart',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  void window.loadFile(join(here, 'index.html'))
}

void app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
