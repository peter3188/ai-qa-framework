import { readdir, readFile } from 'node:fs/promises'
import { isAbsolute, join, matchesGlob, posix as posixPath, relative, sep } from 'node:path'
import type { MutationRun, ProjectConfig, TestRunResult } from '@aqf/core'
import {
  coberturaToLcov,
  fromJUnitXml,
  fromNUnitXml,
  fromPitXml,
  fromStrykerJson,
  jacocoToLcov,
} from '@aqf/runner'

/**
 * Reports of the projects declared in qa.config (Android, iOS, Unity …; docs/multiplatform.md §4.2),
 * normalized so the Quality Gate, traceability and dashboard treat them like web reports.
 */
export interface DeclaredReports {
  unit: TestRunResult[]
  e2e: TestRunResult[]
  /** lcov text and the directory its relative `SF:` paths start from. */
  lcov: { text: string; workspaceDir: string }[]
  mutation: MutationRun[]
  /** Projects that produced coverage (for G5's "changed source without coverage"). */
  coverageDirs: string[]
  /** Unreadable or missing reports, for the summary. */
  notes: string[]
}

const posix = (path: string) => path.split(sep).join('/')
const GLOB = /[*?[{]/

/** Files under `root` matching `pattern` (relative to root). Walks only the static prefix. */
export async function globFiles(root: string, pattern: string): Promise<string[]> {
  const segments = pattern.split('/')
  const firstGlob = segments.findIndex((s) => GLOB.test(s))
  if (firstGlob === -1) {
    try {
      await readFile(join(root, pattern))
      return [pattern]
    } catch {
      return []
    }
  }
  const base = segments.slice(0, firstGlob).join('/')
  let entries: string[]
  try {
    entries = await readdir(join(root, base), { recursive: true })
  } catch {
    return []
  }
  return entries
    .map((e) => posix(base ? `${base}/${e}` : e))
    .filter((p) => matchesGlob(p, pattern))
    .sort()
}

const join2 = (dir: string, sub: string) =>
  [dir, sub]
    .map((p) => p.replace(/^\.\/?|\/+$/g, ''))
    .filter(Boolean)
    .join('/')

export async function loadDeclaredReports(
  cwd: string,
  projects: readonly ProjectConfig[],
): Promise<DeclaredReports> {
  const out: DeclaredReports = {
    unit: [],
    e2e: [],
    lcov: [],
    mutation: [],
    coverageDirs: [],
    notes: [],
  }
  const read = (path: string) => readFile(join(cwd, path), 'utf8')

  for (const project of projects) {
    const root = join(cwd, project.dir)
    const each = async (pattern: string, load: (path: string, text: string) => void) => {
      const files = await globFiles(root, pattern)
      if (files.length === 0) out.notes.push(`${project.dir}: 리포트 없음 (${pattern})`)
      for (const file of files) {
        const path = `${project.dir}/${file}`
        try {
          load(path, await read(path))
        } catch (error) {
          out.notes.push(`${path}: 읽지 못함 (${(error as Error).message.split('\n')[0]})`)
        }
      }
    }

    // Test file paths become repository-relative, so trace.testFiles (`apps/**`) and the
    // dashboard see them like web tests (Maestro writes `file` relative to its cwd, or absolute).
    const rebase = (run: TestRunResult): TestRunResult => ({
      ...run,
      results: {
        ...run.results,
        tests: run.results.tests.map((t) =>
          t.filePath === undefined
            ? t
            : { ...t, filePath: repoRelative(t.filePath, project.dir, cwd) },
        ),
      },
    })

    for (const kind of ['unit', 'e2e'] as const) {
      for (const spec of project.reports[kind]) {
        const tool = `${project.platform}/${spec.tool ?? spec.format}`
        await each(spec.path, (_path, text) => {
          const options = { tool, defaultFilePath: project.dir }
          out[kind].push(
            rebase(
              spec.format === 'junit' ? fromJUnitXml(text, options) : fromNUnitXml(text, options),
            ),
          )
        })
      }
    }

    for (const spec of project.reports.coverage) {
      const sourceRoot = join2(project.dir, spec.sourceRoot)
      await each(spec.path, (_path, text) => {
        if (spec.format === 'lcov') {
          // After stripping the other machine's checkout path, paths are repository-relative.
          const prefix = spec.stripPrefix
          out.lcov.push(
            prefix
              ? { text: text.replaceAll(`SF:${prefix}`, 'SF:'), workspaceDir: '' }
              : { text, workspaceDir: sourceRoot },
          )
        } else {
          const lcov =
            spec.format === 'jacoco'
              ? jacocoToLcov(text, { sourceRoot })
              : coberturaToLcov(text, { sourceRoot })
          out.lcov.push({ text: lcov, workspaceDir: '' })
        }
        if (!out.coverageDirs.includes(project.dir)) out.coverageDirs.push(project.dir)
      })
    }

    for (const spec of project.reports.mutation) {
      await each(spec.path, (_path, text) => {
        const sourceRoot = join2(project.dir, spec.sourceRoot)
        out.mutation.push(
          spec.format === 'pit'
            ? fromPitXml(text, { sourceRoot })
            : fromStrykerJson(JSON.parse(text), { workspaceDir: sourceRoot }),
        )
      })
    }
  }
  return out
}

/** Test globs of declared projects (relative to each project, like workspace test globs). */
export const projectTestGlobs = (projects: readonly ProjectConfig[]) => [
  ...new Set(projects.flatMap((p) => p.tests)),
]

/**
 * A test file path from a report → repository-relative. Relative paths are read from the project
 * folder; absolute ones (another machine's checkout) are cut at `/<dir>/`, else the project folder.
 */
export function repoRelative(file: string, dir: string, cwd: string): string {
  const path = file.replaceAll('\\', '/')
  const windows = /^[A-Za-z]:\//.test(path)
  if (isAbsolute(path) || windows) {
    const local = windows ? '..' : relative(cwd, path).replaceAll(sep, '/')
    if (!isAbsolute(local) && !local.startsWith('..')) return local
    const at = path.lastIndexOf(`/${dir}/`)
    return at >= 0 ? path.slice(at + 1) : dir
  }
  if (path === dir || path.startsWith(`${dir}/`)) return path
  return posixPath.join(dir, path)
}
