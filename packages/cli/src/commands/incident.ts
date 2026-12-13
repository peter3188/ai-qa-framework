import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, matchesGlob, resolve } from 'node:path'
import { inTraceScope } from '@aqf/core'
import { discoverProjects } from '@aqf/impact'
import {
  incidentFromIssue,
  lintIncidents,
  loadIncidentFiles,
  type IncidentLintResult,
  type IssueInput,
} from '@aqf/incidents'
import { lintRequirements, loadRequirementFiles } from '@aqf/requirements'
import { loadQaConfig } from '../config.ts'
import { formatIssues, type CommandResult } from './req-lint.ts'
import { testgen, type TestgenOptions } from './testgen.ts'

/** Requirements are optional here: a project may track incidents without requirement files. */
async function loadRequirements(dir: string, cwd: string) {
  try {
    return lintRequirements(await loadRequirementFiles(dir, cwd)).requirements
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

/** Lints incidents against requirements and the test files in the trace scope. */
async function lintAll(cwd: string, requirementsDir: string): Promise<IncidentLintResult> {
  const config = await loadQaConfig(cwd)
  const requirements = await loadRequirements(requirementsDir, cwd)
  const projects = await discoverProjects(cwd)
  const testGlobs = [...config.impact.unitTests, ...config.impact.e2eTests]
  const testPaths = projects.flatMap((p) =>
    p.files.filter(
      (f) =>
        testGlobs.some((g) => matchesGlob(f.slice(p.dir.length + 1), g)) &&
        inTraceScope(f, config.trace.testFiles, matchesGlob),
    ),
  )
  const tests = await Promise.all(
    testPaths.map(async (path) => ({ path, content: await readFile(join(cwd, path), 'utf8') })),
  )
  return lintIncidents({
    files: await loadIncidentFiles(config.incidentsDir, cwd),
    requirementIds: new Set(requirements.map((r) => r.id)),
    tests,
  })
}

/** `qa incident lint` — documents are valid and resolved incidents keep a regression test. */
export async function incidentLint(options: { cwd: string; dir: string }): Promise<CommandResult> {
  const { incidents, issues, regressionTests } = await lintAll(options.cwd, options.dir)
  const errors = issues.filter((i) => i.severity === 'error').length
  const lines = [
    ...(issues.length > 0 ? [formatIssues(issues)] : []),
    ...incidents.map(
      (i) =>
        `${i.id} [${i.status}] ${i.title} — regression tests: ${regressionTests.get(i.id)?.join(', ') || 'none'}`,
    ),
    `${incidents.length} incident(s), ${errors} error(s), ${issues.length - errors} warning(s)`,
  ]
  return { exitCode: errors > 0 ? 1 : 0, stdout: `${lines.join('\n')}\n` }
}

/** `qa incident new --issue issue.json` — draft document from a GitHub issue (`gh issue view --json`). */
export async function incidentNew(options: {
  cwd: string
  issue: string
  idFile?: string
  now?: Date
}): Promise<CommandResult> {
  const { cwd } = options
  const config = await loadQaConfig(cwd)
  const issue = JSON.parse(await readFile(resolve(cwd, options.issue), 'utf8')) as IssueInput
  const existing = (await loadIncidentFiles(config.incidentsDir, cwd)).map(
    (f) => f.path.split('/').pop()?.replace(/\.md$/, '') ?? '',
  )
  const { id, markdown } = incidentFromIssue(issue, {
    existingIds: existing,
    now: options.now ?? new Date(),
  })
  const path = `${config.incidentsDir}/${id}.md`
  await mkdir(dirname(join(cwd, path)), { recursive: true })
  await writeFile(join(cwd, path), markdown)
  if (options.idFile) await writeFile(resolve(cwd, options.idFile), `${id}\n`)
  return { exitCode: 0, stdout: `${id} → ${path}\n` }
}

/**
 * `qa incident test --id INC-…` — regression test with the testgen engine.
 * Open incidents need a test that fails now (reproduces the bug); resolved ones one that passes.
 */
export async function incidentTest(
  options: Omit<TestgenOptions, 'requirement' | 'target'> & { id: string },
): Promise<CommandResult> {
  const { incidents } = await lintAll(options.cwd, options.dir)
  const incident = incidents.find((i) => i.id === options.id)
  if (!incident) return { exitCode: 1, stdout: `unknown incident ${options.id}\n` }
  if (incident.expected.length === 0) {
    return { exitCode: 1, stdout: `${incident.id} has no "## 기대 동작" items to test\n` }
  }

  // Sources: the incident's components, else the components of its requirements.
  let components = incident.components
  if (components.length === 0) {
    const requirements = await loadRequirements(options.dir, options.cwd)
    components = requirements
      .filter((r) => incident.requirements.includes(r.id))
      .flatMap((r) => r.components)
  }
  if (components.length === 0) {
    return {
      exitCode: 1,
      stdout: `${incident.id} has no components (and no requirements with components)\n`,
    }
  }

  return testgen({
    ...options,
    requirement: incident.id,
    target: {
      title: incident.title,
      criteria: incident.expected.map((text, i) => ({ id: `AC${i + 1}`, text })),
      text: await readFile(join(options.cwd, incident.filePath), 'utf8'),
      components,
      subject: { kind: 'incident', expect: incident.status === 'resolved' ? 'pass' : 'fail' },
    },
  })
}
