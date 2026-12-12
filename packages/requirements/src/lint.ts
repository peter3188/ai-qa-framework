import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { parseRequirement, type Issue, type Requirement } from './parse.ts'

export interface SourceFile {
  path: string
  content: string
}

export interface LintResult {
  requirements: Requirement[]
  issues: Issue[]
}

/** Parses every file and adds cross-file checks (duplicate ids). */
export function lintRequirements(files: readonly SourceFile[]): LintResult {
  const requirements: Requirement[] = []
  const issues: Issue[] = []
  const owners = new Map<string, string>()

  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const result = parseRequirement(file.content, file.path)
    issues.push(...result.issues)
    if (!result.requirement) continue
    const owner = owners.get(result.requirement.id)
    if (owner) {
      issues.push({
        file: file.path,
        severity: 'error',
        message: `duplicate id ${result.requirement.id} (already defined in ${owner})`,
      })
      continue
    }
    owners.set(result.requirement.id, file.path)
    requirements.push(result.requirement)
  }

  return { requirements, issues }
}

/** Files that are documentation, not requirements. */
const IGNORED = /^(README|_.*)\.md$/i

/** Loads `*.md` requirement files from a directory (non-recursive). */
export async function loadRequirementFiles(dir: string, cwd: string): Promise<SourceFile[]> {
  const entries = await readdir(join(cwd, dir), { withFileTypes: true })
  const names = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && !IGNORED.test(entry.name))
    .map((entry) => entry.name)
  return Promise.all(
    names.map(async (name) => {
      const absolute = join(cwd, dir, name)
      return { path: relative(cwd, absolute), content: await readFile(absolute, 'utf8') }
    }),
  )
}

export const hasErrors = (issues: readonly Issue[]) => issues.some((i) => i.severity === 'error')
