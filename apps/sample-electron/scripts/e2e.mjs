// Runs the Playwright Electron tests. Linux CI has no display, so wrap them in a virtual X server.
import { spawnSync } from 'node:child_process'

const args = ['playwright', 'test', ...process.argv.slice(2)]
const headless = process.platform === 'linux' && !process.env.DISPLAY
const [command, commandArgs] = headless ? ['xvfb-run', ['-a', 'npx', ...args]] : ['npx', args]
const result = spawnSync(command, commandArgs, { stdio: 'inherit' })
process.exit(result.status ?? 1)
