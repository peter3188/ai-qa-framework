import { describe, expect, it } from 'vitest'
import { createProcessRunner } from '../src/index.ts'

describe('createProcessRunner', () => {
  const runner = createProcessRunner()

  it('captures stdout and stderr with the exit code', async () => {
    const result = await runner.capture(
      process.execPath,
      ['-e', 'console.log("out"); console.error("err"); process.exit(3)'],
      { cwd: process.cwd() },
    )
    expect(result.code).toBe(3)
    expect(result.output).toContain('out')
    expect(result.output).toContain('err')
  })

  it('keeps only the tail of very long output', async () => {
    const result = await runner.capture(
      process.execPath,
      ['-e', 'process.stdout.write("x".repeat(70000) + "END")'],
      {
        cwd: process.cwd(),
      },
    )
    expect(result.output.length).toBe(64 * 1024)
    expect(result.output.endsWith('END')).toBe(true)
  })

  it('returns the exit code of run', async () => {
    expect(
      await runner.run(process.execPath, ['-e', 'process.exit(0)'], { cwd: process.cwd() }),
    ).toBe(0)
  })

  it('rejects when the command does not exist', async () => {
    await expect(
      runner.capture('aqf-no-such-command', [], { cwd: process.cwd() }),
    ).rejects.toThrow()
  })
})
