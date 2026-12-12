#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
// Runs directly on Node.js >= 22.18 (built-in TypeScript type stripping), no build step.
import { run } from './cli.ts'

try {
  const result = await run(process.argv.slice(2), process.env.INIT_CWD ?? process.cwd())
  process.stdout.write(result.stdout)
  process.exitCode = result.exitCode
} catch (error) {
  process.stderr.write(`qa: ${(error as Error).message}\n`)
  process.exitCode = 1
}
