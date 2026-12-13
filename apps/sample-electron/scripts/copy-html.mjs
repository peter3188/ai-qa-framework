// Copies the window's HTML next to the compiled scripts (tsc only emits .js).
import { copyFileSync, mkdirSync } from 'node:fs'

mkdirSync('dist', { recursive: true })
copyFileSync('src/index.html', 'dist/index.html')
