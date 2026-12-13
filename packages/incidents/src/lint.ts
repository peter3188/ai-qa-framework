import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { parseIncident, type Incident, type Issue } from './document.ts'

export interface SourceFile {
  path: string
  content: string
}

export interface IncidentLintInput {
  files: readonly SourceFile[]
  /** Known requirement ids, to check `requirements:` references. */
  requirementIds: ReadonlySet<string>
  /** Test files (in the trace scope) to look for regression tests. */
  tests: readonly SourceFile[]
}

export interface IncidentLintResult {
  incidents: Incident[]
  issues: Issue[]
  /** Incident id → test files that reference it. */
  regressionTests: Map<string, string[]>
}

/** Validates incident documents and that resolved incidents keep a regression test. */
export function lintIncidents(input: IncidentLintInput): IncidentLintResult {
  const incidents: Incident[] = []
  const issues: Issue[] = []
  const owners = new Map<string, string>()

  for (const file of [...input.files].sort((a, b) => a.path.localeCompare(b.path))) {
    const parsed = parseIncident(file.content, file.path)
    issues.push(...parsed.issues)
    const incident = parsed.incident
    if (!incident) continue
    const owner = owners.get(incident.id)
    if (owner) {
      issues.push({
        file: file.path,
        severity: 'error',
        message: `duplicate id ${incident.id} (already defined in ${owner})`,
      })
      continue
    }
    owners.set(incident.id, file.path)
    for (const req of incident.requirements) {
      if (!input.requirementIds.has(req)) {
        issues.push({ file: file.path, severity: 'error', message: `unknown requirement ${req}` })
      }
    }
    incidents.push(incident)
  }

  const regressionTests = new Map<string, string[]>()
  for (const incident of incidents) {
    // `INC-2026-001` or the identifier form `INC_2026_001` (docs/multiplatform.md §5).
    const [, year, number] = incident.id.split('-')
    const pattern = new RegExp(`(?<![A-Za-z0-9])INC[-_]${year}[-_]${number}(?![0-9])`)
    const tests = input.tests.filter((t) => pattern.test(t.content)).map((t) => t.path)
    regressionTests.set(incident.id, tests)
    if (tests.length > 0) continue
    issues.push({
      file: incident.filePath,
      severity: incident.status === 'resolved' ? 'error' : 'warning',
      message:
        incident.status === 'resolved'
          ? `resolved incident ${incident.id} has no regression test (tag a test with @${incident.id})`
          : `no regression test references @${incident.id} yet`,
    })
  }

  return { incidents, issues, regressionTests }
}

/** Loads `*.md` incident files (README / `_`-prefixed files are documentation). */
export async function loadIncidentFiles(dir: string, cwd: string): Promise<SourceFile[]> {
  let entries: string[]
  try {
    entries = await readdir(join(cwd, dir))
  } catch {
    return []
  }
  const names = entries.filter((n) => n.endsWith('.md') && !/^(README|_.*)\.md$/i.test(n)).sort()
  return Promise.all(
    names.map(async (name) => ({
      path: relative(cwd, join(cwd, dir, name)),
      content: await readFile(join(cwd, dir, name), 'utf8'),
    })),
  )
}
