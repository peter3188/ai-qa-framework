import { spawn } from 'node:child_process'
import type { ProcessRunner } from '@aqf/core'

/** ProcessRunner that inherits stdio, so test output streams to the terminal / CI log. */
export function createProcessRunner(): ProcessRunner {
  return {
    run(command, args, { cwd }) {
      return new Promise((resolve, reject) => {
        const child = spawn(command, [...args], { cwd, stdio: 'inherit' })
        child.on('error', reject)
        child.on('close', (code, signal) => resolve(code ?? (signal ? 1 : 0)))
      })
    },
  }
}
