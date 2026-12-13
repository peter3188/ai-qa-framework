import { matchesGlob } from 'node:path'
import {
  impactReportSchema,
  type ChangedFile,
  type ImpactConfig,
  type ImpactReport,
  type SelectionMode,
} from '@aqf/core'
import { affectedBy, isSourceFile, type DependencyGraph, type Project } from './graph.ts'

/** The parts of a requirement that impact analysis needs. */
export interface RequirementComponents {
  id: string
  components: readonly string[]
}

export interface AnalyzeInput {
  base: string
  head: string
  changed: readonly ChangedFile[]
  projects: readonly Project[]
  graph: DependencyGraph
  requirements: readonly RequirementComponents[]
  /** REQ ids referenced by each E2E spec (repository-relative path → ids). */
  e2eRefs: ReadonlyMap<string, ReadonlySet<string>>
  /** Test files that always run (incident regression tests, docs/qa-strategy.md §7). */
  alwaysRun?: ReadonlySet<string>
  /**
   * Directories of non-npm projects declared in qa.config (`projects`). Their changes are not
   * "outside every workspace": `qa run` runs that project's own commands instead.
   */
  declaredDirs?: readonly string[]
  config: ImpactConfig
  now?: Date
}

const matchesAny = (path: string, globs: readonly string[]) =>
  globs.some((glob) => matchesGlob(path, glob))

const within = (project: Project, path: string) => path.startsWith(`${project.dir}/`)
const local = (project: Project, path: string) => path.slice(project.dir.length + 1)

/** Decides which unit tests and E2E specs a change needs. Pure: all I/O happens before. */
export function analyzeImpact(input: AnalyzeInput): ImpactReport {
  const { config, projects } = input
  const always = input.alwaysRun ?? new Set<string>()
  const relevant = input.changed.filter((file) => !matchesAny(file.path, config.ignore))

  // ---- Fail-safe rules: when in doubt, run everything (or everything in one project).
  const fullRunReasons: { file: string; reason: string }[] = []
  const projectFullRun = new Map<string, string[]>()
  const addProjectFull = (project: Project, reason: string) => {
    projectFullRun.set(project.dir, [...(projectFullRun.get(project.dir) ?? []), reason])
  }

  const declared = (path: string) =>
    (input.declaredDirs ?? []).some((dir) => path.startsWith(`${dir}/`))

  for (const file of relevant) {
    if (declared(file.path) && (file.oldPath === undefined || declared(file.oldPath))) continue
    const project = projects.find((p) => within(p, file.path))
    if (matchesAny(file.path, config.fullRun)) {
      fullRunReasons.push({ file: file.path, reason: 'build or dependency configuration changed' })
    } else if (
      (file.status === 'deleted' || file.status === 'renamed') &&
      isSourceFile(file.oldPath ?? file.path)
    ) {
      fullRunReasons.push({
        file: file.oldPath ?? file.path,
        reason: `source file ${file.status} (its dependents cannot be traced)`,
      })
    } else if (!project) {
      fullRunReasons.push({ file: file.path, reason: 'file outside every workspace' })
    } else if (project.nuxt === null) {
      fullRunReasons.push({
        file: file.path,
        reason: `Nuxt types missing in ${project.dir} (run nuxt prepare); auto-imports unknown`,
      })
    } else if (!isSourceFile(file.path)) {
      addProjectFull(project, `${file.path}: non-source file (fixture, asset or data)`)
    }
  }
  const fullRun = fullRunReasons.length > 0

  // ---- Dependency graph: every file that (transitively) depends on a changed file.
  const affected = affectedBy(
    input.graph,
    relevant.map((file) => file.path),
  )

  // ---- Requirements touched by the affected files.
  const requirements = input.requirements
    .map((req) => ({
      id: req.id,
      files: [...affected].filter((file) => matchesAny(file, req.components)).sort(),
    }))
    .filter((req) => req.files.length > 0)
  const touchedIds = new Set(requirements.map((r) => r.id))

  // ---- Unit tests per project.
  const unitProjects = projects
    .map((project) => {
      const all = project.files.filter((f) => matchesAny(local(project, f), config.unitTests))
      if (all.length === 0) return undefined
      const reasons = projectFullRun.get(project.dir)
      const selected = all.filter((f) => affected.has(f) || always.has(f))
      const mode: SelectionMode =
        fullRun || reasons ? 'all' : selected.length > 0 ? 'selected' : 'none'
      return {
        dir: project.dir,
        mode,
        tests: (mode === 'all' ? all : selected).map((f) => local(project, f)),
      }
    })
    .filter((p) => p !== undefined)

  // ---- E2E specs per project: changed specs + specs tagged with touched requirements.
  const e2eReasons: string[] = []
  const e2eProjects = projects
    .map((project) => {
      const all = project.files.filter((f) => matchesAny(local(project, f), config.e2eTests))
      if (all.length === 0) return undefined
      const unitPatterns = config.unitTests
      const appSources = [...affected].filter(
        (f) =>
          within(project, f) &&
          !matchesAny(local(project, f), config.e2eTests) &&
          !matchesAny(local(project, f), unitPatterns),
      )
      const unmapped = appSources.filter(
        (f) => !input.requirements.some((req) => matchesAny(f, req.components)),
      )

      let mode: SelectionMode
      let specs: string[]
      if (fullRun) {
        mode = 'all'
        specs = all
        e2eReasons.push(`${project.dir}: full run (fail-safe rule)`)
      } else if (projectFullRun.has(project.dir)) {
        mode = 'all'
        specs = all
        e2eReasons.push(`${project.dir}: ${projectFullRun.get(project.dir)?.join('; ')}`)
      } else if (unmapped.length > 0) {
        mode = 'all'
        specs = all
        e2eReasons.push(
          `${project.dir}: not linked to any requirement → all specs: ${unmapped.join(', ')}`,
        )
      } else {
        specs = all.filter(
          (spec) =>
            affected.has(spec) ||
            always.has(spec) ||
            [...(input.e2eRefs.get(spec) ?? [])].some((id) => touchedIds.has(id)),
        )
        mode = specs.length > 0 ? 'selected' : 'none'
        const untested = [...touchedIds].filter(
          (id) =>
            ![...input.e2eRefs.entries()].some(
              ([spec, ids]) => within(project, spec) && ids.has(id),
            ),
        )
        if (untested.length > 0 && appSources.length > 0) {
          e2eReasons.push(`${project.dir}: no E2E spec references ${untested.join(', ')}`)
        }
      }
      return { dir: project.dir, mode, specs: specs.map((f) => local(project, f)) }
    })
    .filter((p) => p !== undefined)

  const overall = (modes: SelectionMode[]): SelectionMode =>
    modes.includes('all') && modes.every((m) => m === 'all')
      ? 'all'
      : modes.some((m) => m !== 'none')
        ? 'selected'
        : 'none'

  return impactReportSchema.parse({
    generatedAt: (input.now ?? new Date()).toISOString(),
    base: input.base,
    head: input.head,
    changedFiles: input.changed,
    fullRunReasons,
    unit: { mode: overall(unitProjects.map((p) => p.mode)), projects: unitProjects },
    e2e: {
      mode: overall(e2eProjects.map((p) => p.mode)),
      projects: e2eProjects,
      reasons: e2eReasons,
    },
    requirements,
    affectedFiles: [...affected].sort(),
  })
}

const REQ_ID = /REQ-\d{3,}/g

/** REQ ids mentioned anywhere in an E2E spec (tags such as `@REQ-001:AC2`). */
export function requirementIdsIn(source: string): Set<string> {
  return new Set(source.match(REQ_ID) ?? [])
}
