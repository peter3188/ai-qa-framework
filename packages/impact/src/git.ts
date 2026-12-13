import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { ChangedFile, GitClient } from '@aqf/core'

const run = promisify(execFile)

const STATUS: Record<string, ChangedFile['status']> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
}

/** Parses `git diff --name-status -z` output (NUL separated, rename scores like R087). */
export function parseNameStatus(output: string): ChangedFile[] {
  const fields = output.split('\0').filter((field) => field.length > 0)
  const files: ChangedFile[] = []
  for (let i = 0; i < fields.length;) {
    const code = fields[i++] ?? ''
    const status = STATUS[code.charAt(0)] ?? 'other'
    if (status === 'renamed' || status === 'copied') {
      const oldPath = fields[i++]
      const path = fields[i++]
      if (path && oldPath) files.push({ path, status, oldPath })
    } else {
      const path = fields[i++]
      if (path) files.push({ path, status })
    }
  }
  return files
}

/** GitClient backed by the git CLI. */
export function createGitClient(cwd: string): GitClient {
  return {
    async changedFiles(base, head) {
      const { stdout } = await run(
        'git',
        ['diff', '--name-status', '-z', '--find-renames', `${base}...${head}`],
        { cwd, maxBuffer: 32 * 1024 * 1024 },
      )
      return parseNameStatus(stdout)
    },
    async unifiedDiff(base, head) {
      const { stdout } = await run(
        'git',
        ['diff', '-U0', '--no-color', '--no-ext-diff', '--find-renames', `${base}...${head}`],
        { cwd, maxBuffer: 64 * 1024 * 1024 },
      )
      return stdout
    },
    async fileAt(ref, path) {
      try {
        const { stdout } = await run('git', ['show', `${ref}:${path}`], {
          cwd,
          maxBuffer: 16 * 1024 * 1024,
        })
        return stdout
      } catch {
        return undefined
      }
    },
  }
}
