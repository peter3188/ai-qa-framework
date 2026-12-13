import { matchesGlob } from 'node:path'
import type { GitClient, ImpactConfig, ImpactReport } from '@aqf/core'
import { analyzeImpact, requirementIdsIn, type RequirementComponents } from './analyze.ts'
import { buildDependencyGraph, discoverProjects, fileReader } from './graph.ts'

export interface ImpactOptions {
  repoRoot: string
  base: string
  head: string
  git: GitClient
  config: ImpactConfig
  requirements: readonly RequirementComponents[]
  /** Non-npm project directories from qa.config `projects` (see AnalyzeInput.declaredDirs). */
  declaredDirs?: readonly string[]
  read?: (path: string) => Promise<string>
  now?: Date
}

/** Incident regression tests (`@INC-2026-001`, or `INC_2026_001` in identifiers) run on every change. */
const INCIDENT_REF = /(?<![A-Za-z0-9])INC[-_]\d{4}[-_]\d{3,}(?![0-9])/

/** Runs the whole analysis against a working tree checked out at `head`. */
export async function computeImpact(options: ImpactOptions): Promise<ImpactReport> {
  const read = options.read ?? fileReader(options.repoRoot)
  const [changed, projects] = await Promise.all([
    options.git.changedFiles(options.base, options.head),
    discoverProjects(options.repoRoot),
  ])
  const graph = await buildDependencyGraph({ repoRoot: options.repoRoot, projects, read })

  const e2eRefs = new Map<string, Set<string>>()
  const alwaysRun = new Set<string>()
  const testGlobs = [...options.config.unitTests, ...options.config.e2eTests]
  for (const project of projects) {
    for (const file of project.files) {
      const local = file.slice(project.dir.length + 1)
      if (!testGlobs.some((glob) => matchesGlob(local, glob))) continue
      const source = await read(file)
      if (INCIDENT_REF.test(source)) alwaysRun.add(file)
      if (options.config.e2eTests.some((glob) => matchesGlob(local, glob))) {
        e2eRefs.set(file, requirementIdsIn(source))
      }
    }
  }

  return analyzeImpact({
    base: options.base,
    head: options.head,
    changed,
    projects,
    graph,
    requirements: options.requirements,
    e2eRefs,
    alwaysRun,
    ...(options.declaredDirs ? { declaredDirs: options.declaredDirs } : {}),
    config: options.config,
    ...(options.now ? { now: options.now } : {}),
  })
}
