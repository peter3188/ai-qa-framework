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
  read?: (path: string) => Promise<string>
  now?: Date
}

/** Runs the whole analysis against a working tree checked out at `head`. */
export async function computeImpact(options: ImpactOptions): Promise<ImpactReport> {
  const read = options.read ?? fileReader(options.repoRoot)
  const [changed, projects] = await Promise.all([
    options.git.changedFiles(options.base, options.head),
    discoverProjects(options.repoRoot),
  ])
  const graph = await buildDependencyGraph({ repoRoot: options.repoRoot, projects, read })

  const e2eRefs = new Map<string, Set<string>>()
  for (const project of projects) {
    for (const file of project.files) {
      const local = file.slice(project.dir.length + 1)
      if (options.config.e2eTests.some((glob) => matchesGlob(local, glob))) {
        e2eRefs.set(file, requirementIdsIn(await read(file)))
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
    config: options.config,
    ...(options.now ? { now: options.now } : {}),
  })
}
