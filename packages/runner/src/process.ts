import { spawn } from 'node:child_process'
import type { ProcessRunner } from '@aqf/core'

const MAX_OUTPUT = 64 * 1024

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
    capture(command, args, { cwd }) {
      return new Promise((resolve, reject) => {
        const child = spawn(command, [...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
        let output = ''
        const keep = (chunk: Buffer) => {
          output = (output + chunk.toString('utf8')).slice(-MAX_OUTPUT)
        }
        child.stdout.on('data', keep)
        child.stderr.on('data', keep)
        child.on('error', reject)
        child.on('close', (code, signal) => resolve({ code: code ?? (signal ? 1 : 0), output }))
      })
    },
  }
}
