/** One changed line in `git diff -U0` output. */
export interface DiffLine {
  /** Line number on the side the line belongs to (new file for added, old file for removed). */
  line: number
  text: string
}

export interface FileDiff {
  /** Path after the change (`b/` side); the old path for deletions. */
  path: string
  added: DiffLine[]
  removed: DiffLine[]
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

/** `b/dir/a b.ts\t` or `"b/caf\303\251.ts"` → repository-relative path. */
function cleanPath(raw: string): string {
  let path = raw.replace(/\t$/, '')
  if (path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1).replace(/\\"/g, '"')
  return path.replace(/^[ab]\//, '')
}

/** Parses `git diff -U0 --no-color` output. Binary files yield no lines. */
export function parseUnifiedDiff(output: string): FileDiff[] {
  const files: FileDiff[] = []
  let current: FileDiff | undefined
  let oldLine = 0
  let newLine = 0

  for (const raw of output.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      const match = /^diff --git a\/(.+) b\/(.+)$/.exec(raw)
      current = { path: match?.[2] ?? '', added: [], removed: [] }
      files.push(current)
      continue
    }
    if (!current) continue
    if (raw.startsWith('--- ')) {
      // Deleted files keep their old path.
      const from = raw.slice(4)
      if (from !== '/dev/null' && current.path === '') current.path = cleanPath(from)
      continue
    }
    if (raw.startsWith('+++ ')) {
      const to = raw.slice(4)
      if (to !== '/dev/null') current.path = cleanPath(to)
      continue
    }
    const hunk = HUNK.exec(raw)
    if (hunk) {
      oldLine = Number(hunk[1])
      newLine = Number(hunk[2])
      continue
    }
    if (raw.startsWith('+')) current.added.push({ line: newLine++, text: raw.slice(1) })
    else if (raw.startsWith('-')) current.removed.push({ line: oldLine++, text: raw.slice(1) })
    else if (raw.startsWith(' ')) {
      oldLine++
      newLine++
    }
  }
  return files.filter((file) => file.path !== '')
}
