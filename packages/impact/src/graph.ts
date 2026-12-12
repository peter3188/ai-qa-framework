import { readdir, readFile } from 'node:fs/promises'
import { dirname, extname, join, relative, sep } from 'node:path'
import { loadNuxtInfo, type Alias, type NuxtInfo } from './nuxt.ts'
import {
  extractComponentTags,
  extractIdentifiers,
  extractImports,
  extractTemplateIdentifiers,
  splitVue,
} from './scan.ts'

export const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.vue']
const SKIP_DIRS = new Set([
  'node_modules',
  '.nuxt',
  '.output',
  'dist',
  'coverage',
  'reports',
  'test-results',
  'playwright-report',
  '.git',
])

/** Repository-relative POSIX path. */
const toRepoPath = (repoRoot: string, absolute: string) =>
  relative(repoRoot, absolute).split(sep).join('/')

export const isSourceFile = (path: string) =>
  SOURCE_EXTENSIONS.includes(extname(path)) && !path.endsWith('.d.ts')

export interface Project {
  /** Repository-relative directory, e.g. `apps/sample-app`. */
  dir: string
  name: string
  /** Entry file of `exports["."]`, repository-relative, when the package has one. */
  entry?: string
  /** Present for Nuxt projects. `null` when the project is Nuxt but `nuxt prepare` has not run. */
  nuxt?: NuxtInfo | null
  /** All source files of the project, repository-relative. */
  files: string[]
}

async function walk(root: string, dir = root): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) files.push(...(await walk(root, join(dir, entry.name))))
    } else if (entry.isFile()) {
      files.push(join(dir, entry.name))
    }
  }
  return files
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return undefined
  }
}

interface PackageJson {
  name?: string
  workspaces?: string[]
  exports?: string | Record<string, string | Record<string, string>>
}

function entryOf(pkg: PackageJson): string | undefined {
  const root = typeof pkg.exports === 'object' ? pkg.exports['.'] : pkg.exports
  if (typeof root === 'string') return root
  if (root && typeof root === 'object') return root.import ?? root.default
  return undefined
}

/** Finds npm workspaces (only `dir/*` patterns are supported) and their source files. */
export async function discoverProjects(repoRoot: string): Promise<Project[]> {
  const rootPkg = await readJson<PackageJson>(join(repoRoot, 'package.json'))
  const projects: Project[] = []
  for (const pattern of rootPkg?.workspaces ?? []) {
    const base = pattern.replace(/\/\*$/, '')
    let names: string[] = []
    try {
      names = pattern.endsWith('/*')
        ? (await readdir(join(repoRoot, base), { withFileTypes: true }))
            .filter((d) => d.isDirectory())
            .map((d) => d.name)
        : ['']
    } catch {
      continue
    }
    for (const name of names.sort()) {
      const root = join(repoRoot, base, name)
      const pkg = await readJson<PackageJson>(join(root, 'package.json'))
      if (!pkg) continue
      const all = await walk(root)
      const isNuxt = all.some(
        (f) => /[\\/]nuxt\.config\.[cm]?[jt]s$/.test(f) && dirname(f) === root,
      )
      const entry = entryOf(pkg)
      projects.push({
        dir: toRepoPath(repoRoot, root),
        name: pkg.name ?? toRepoPath(repoRoot, root),
        ...(entry ? { entry: toRepoPath(repoRoot, join(root, entry)) } : {}),
        ...(isNuxt ? { nuxt: (await loadNuxtInfo(root)) ?? null } : {}),
        files: all
          .filter(isSourceFile)
          .map((f) => toRepoPath(repoRoot, f))
          .sort(),
      })
    }
  }
  return projects
}

export interface DependencyGraph {
  /** file → files it depends on (repository-relative). */
  dependencies: Map<string, Set<string>>
  /** file → files that depend on it. */
  dependents: Map<string, Set<string>>
}

function candidates(base: string): string[] {
  const withoutJs = base.replace(/\.(m|c)?js$/, '')
  const list = [base]
  for (const stem of new Set([base, withoutJs])) {
    for (const ext of SOURCE_EXTENSIONS) list.push(stem + ext)
    for (const ext of SOURCE_EXTENSIONS) list.push(`${stem}/index${ext}`)
  }
  return list
}

function applyAlias(specifier: string, aliases: readonly Alias[]): string | undefined {
  for (const alias of aliases) {
    if (specifier === alias.key) return alias.target
    if (alias.prefix && specifier.startsWith(`${alias.key}/`)) {
      return join(alias.target, specifier.slice(alias.key.length + 1))
    }
  }
  return undefined
}

export interface GraphInput {
  repoRoot: string
  projects: readonly Project[]
  /** Reads a repository-relative file. Injected so tests can use in-memory sources. */
  read: (path: string) => Promise<string>
}

/** Builds the import graph, including Nuxt auto-imported composables/utils and components. */
export async function buildDependencyGraph(input: GraphInput): Promise<DependencyGraph> {
  const { repoRoot, projects } = input
  const known = new Set(projects.flatMap((p) => p.files))
  const packages = new Map(
    projects.filter((p) => p.entry).map((p) => [p.name, p.entry as string] as const),
  )
  const dependencies = new Map<string, Set<string>>()
  const dependents = new Map<string, Set<string>>()

  const link = (from: string, to: string) => {
    if (from === to || !known.has(to)) return
    if (!dependencies.has(from)) dependencies.set(from, new Set())
    dependencies.get(from)?.add(to)
    if (!dependents.has(to)) dependents.set(to, new Set())
    dependents.get(to)?.add(from)
  }

  const resolveAbsolute = (absolute: string) =>
    candidates(toRepoPath(repoRoot, absolute)).find((c) => known.has(c))

  /** Nuxt writes auto-import paths without extensions (`../app/utils/cart`): resolve them. */
  const resolveMap = (map: ReadonlyMap<string, string> | undefined) => {
    const resolved = new Map<string, string>()
    for (const [name, absolute] of map ?? []) {
      const file = resolveAbsolute(absolute)
      if (file) resolved.set(name, file)
    }
    return resolved
  }

  for (const project of projects) {
    const nuxt = project.nuxt ?? undefined
    const autoImports = resolveMap(nuxt?.autoImports)
    const components = resolveMap(nuxt?.components)

    for (const file of project.files) {
      const source = await input.read(file)
      const isVue = file.endsWith('.vue')
      const parts = isVue ? splitVue(source) : { script: source, template: '' }

      for (const specifier of extractImports(parts.script)) {
        let target: string | undefined
        if (specifier.startsWith('.')) {
          target = resolveAbsolute(join(repoRoot, dirname(file), specifier))
        } else if (packages.has(specifier)) {
          target = packages.get(specifier)
        } else {
          const aliased = nuxt ? applyAlias(specifier, nuxt.aliases) : undefined
          if (aliased) target = resolveAbsolute(aliased)
        }
        if (target) link(file, target)
      }

      if (nuxt) {
        const identifiers = extractIdentifiers(parts.script)
        for (const id of extractTemplateIdentifiers(parts.template)) identifiers.add(id)
        for (const id of identifiers) {
          const target = autoImports.get(id)
          if (target) link(file, target)
        }
        for (const tag of extractComponentTags(parts.template)) {
          const target = components.get(tag)
          if (target) link(file, target)
        }
      }
    }
  }

  return { dependencies, dependents }
}

/** Files reachable from `changed` by following dependents (the changed files included). */
export function affectedBy(graph: DependencyGraph, changed: Iterable<string>): Set<string> {
  const seen = new Set<string>()
  const queue = [...changed]
  while (queue.length > 0) {
    const file = queue.pop() as string
    if (seen.has(file)) continue
    seen.add(file)
    for (const dependent of graph.dependents.get(file) ?? []) queue.push(dependent)
  }
  return seen
}

/** Default reader for {@link GraphInput.read}. */
export const fileReader = (repoRoot: string) => (path: string) =>
  readFile(join(repoRoot, path), 'utf8')
