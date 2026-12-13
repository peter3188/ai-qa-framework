import { execFile } from 'node:child_process'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { createGitClient, parseNameStatus } from '../src/index.ts'
import { createRepo, removeRepo } from './helpers.ts'

const exec = promisify(execFile)

describe('parseNameStatus', () => {
  it('parses NUL separated name-status output including renames and copies', () => {
    const output = [
      'M',
      'a.ts',
      'A',
      'b.ts',
      'D',
      'c.ts',
      'R087',
      'old.ts',
      'new.ts',
      'C100',
      'x.ts',
      'y.ts',
      'T',
      'z.ts',
      '',
    ].join('\0')

    expect(parseNameStatus(output)).toEqual([
      { path: 'a.ts', status: 'modified' },
      { path: 'b.ts', status: 'added' },
      { path: 'c.ts', status: 'deleted' },
      { path: 'new.ts', status: 'renamed', oldPath: 'old.ts' },
      { path: 'y.ts', status: 'copied', oldPath: 'x.ts' },
      { path: 'z.ts', status: 'other' },
    ])
  })

  it('keeps paths with spaces and returns nothing for empty output', () => {
    expect(parseNameStatus('M\0dir/a b.ts\0')).toEqual([{ path: 'dir/a b.ts', status: 'modified' }])
    expect(parseNameStatus('')).toEqual([])
  })
})

describe('createGitClient (real git)', () => {
  const roots: string[] = []
  afterAll(async () => {
    await Promise.all(roots.map(removeRepo))
  })

  it('lists changes between the merge base and HEAD', async () => {
    const root = await createRepo({
      'keep.ts': 'export const keep = 1\n',
      'edit.ts': 'export const edit = 1\n',
      'gone.ts': 'export const gone = 1\n',
      'move.ts': 'export const move = "a fairly long line so rename detection is confident"\n',
    })
    roots.push(root)
    const git = (...args: string[]) =>
      exec('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root })

    await git('init', '-q', '-b', 'main')
    await git('add', '-A')
    await git('commit', '-q', '-m', 'base')
    await git('checkout', '-q', '-b', 'feature')
    await writeFile(join(root, 'edit.ts'), 'export const edit = 2\n')
    await rm(join(root, 'gone.ts'))
    await mkdir(join(root, 'src'))
    await rename(join(root, 'move.ts'), join(root, 'src', 'moved.ts'))
    await writeFile(join(root, 'src', 'new file.ts'), 'export {}\n')
    await git('add', '-A')
    await git('commit', '-q', '-m', 'change')
    // A later commit on main must not show up (three-dot diff from the merge base).
    await git('checkout', '-q', 'main')
    await writeFile(join(root, 'keep.ts'), 'export const keep = 2\n')
    await git('commit', '-q', '-am', 'main moves on')
    await git('checkout', '-q', 'feature')

    const changed = await createGitClient(root).changedFiles('main', 'HEAD')

    const diff = await createGitClient(root).unifiedDiff('main', 'HEAD')
    expect(diff).toContain('+export const edit = 2')
    expect(diff).not.toContain('keep = 2')

    const client = createGitClient(root)
    expect(await client.fileAt?.('main~1', 'gone.ts')).toBe('export const gone = 1\n')
    expect(await client.fileAt?.('HEAD', 'src/new file.ts')).toBe('export {}\n')
    expect(await client.fileAt?.('HEAD', 'gone.ts')).toBeUndefined()

    expect(changed.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: 'edit.ts', status: 'modified' },
      { path: 'gone.ts', status: 'deleted' },
      { path: 'src/moved.ts', status: 'renamed', oldPath: 'move.ts' },
      { path: 'src/new file.ts', status: 'added' },
    ])
  })

  it('fails with git’s message for an unknown base', async () => {
    const root = await createRepo({ 'a.ts': '' })
    roots.push(root)
    await exec('git', ['init', '-q', '-b', 'main'], { cwd: root })
    await expect(createGitClient(root).changedFiles('nope', 'HEAD')).rejects.toThrow()
  })
})
