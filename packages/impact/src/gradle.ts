import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ModuleGraph, ModuleGraphReader, ProjectModule } from '@aqf/core'

/**
 * Static Gradle module graph (docs/multiplatform.md §4.3): `include(...)` in settings.gradle(.kts)
 * and `project(":x")` / `projects.x` dependencies in each module's build file. Gradle is not run.
 * Anything it cannot read for certain (computed names, custom `projectDir`, unknown references)
 * throws, and the caller then runs the whole project (fail-safe, like impact's full-run rules).
 */

/** Build configuration: a change here can affect every module. */
const BUILD_FILES = [
  'settings.gradle',
  'settings.gradle.kts',
  'build.gradle',
  'build.gradle.kts',
  '**/build.gradle',
  '**/build.gradle.kts',
  'gradle.properties',
  '**/gradle.properties',
  'gradle/**',
  'gradlew',
  'gradlew.bat',
  '**/*.versions.toml',
  'buildSrc/**',
]

/** Removes `//` and `/* *\/` comments, leaving string literals (which may contain `//`) intact. */
export function stripComments(source: string): string {
  let out = ''
  let quote: string | null = null
  for (let i = 0; i < source.length; i++) {
    const c = source[i] as string
    const next = source[i + 1]
    if (quote) {
      out += c
      if (c === '\\') {
        out += next ?? ''
        i++
      } else if (c === quote) {
        quote = null
      }
    } else if (c === '"' || c === "'") {
      quote = c
      out += c
    } else if (c === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++
      out += '\n'
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      i = end === -1 ? source.length : end + 1
      out += ' '
    } else {
      out += c
    }
  }
  return out
}

const STRING = /["']([^"'\n]*)["']/g

/** String literals of an argument list; throws when anything else (a variable, a call) is in it. */
function literals(args: string, what: string): string[] {
  const rest = args.replace(STRING, '').replace(/[\s,]/g, '')
  if (rest !== '') throw new Error(`${what}: cannot read non-literal arguments (${args.trim()})`)
  return [...args.matchAll(STRING)].map((m) => m[1] as string)
}

const normalize = (name: string) => (name.startsWith(':') ? name : `:${name}`)

/** Module paths from a settings script. Including `:a:b` also makes `:a` a project. */
export function parseGradleSettings(source: string): {
  modules: string[]
  includedBuilds: string[]
} {
  const code = stripComments(source)
  if (/\bprojectDir\b/.test(code)) {
    throw new Error('settings: custom projectDir is not supported by the static module graph')
  }
  const modules = new Set<string>()
  // `include(":a", ":b")` (Kotlin/Groovy, may span lines) or Groovy `include ':a', ':b'`.
  for (const m of code.matchAll(/\binclude\s*\(([^)]*)\)|\binclude[ \t]+([^\n]*)/g)) {
    const args = m[1] ?? m[2] ?? ''
    for (const name of literals(args, 'settings include')) {
      const path = normalize(name)
      const parts = path.split(':').slice(1)
      for (let i = 1; i <= parts.length; i++) modules.add(`:${parts.slice(0, i).join(':')}`)
    }
  }
  const includedBuilds = [...code.matchAll(/\bincludeBuild\s*\(\s*["']([^"']+)["']\s*\)/g)].map(
    (m) => (m[1] as string).replace(/^\.\//, '').replace(/\/$/, ''),
  )
  return { modules: [...modules].sort(), includedBuilds }
}

/** `feature-login` → `featureLogin` (Gradle type-safe project accessors). */
const accessorOf = (path: string) =>
  path
    .split(':')
    .slice(1)
    .map((part) => part.replace(/[-_]+([A-Za-z0-9])/g, (_m, c: string) => c.toUpperCase()))
    .join('.')

/** Module paths a build script depends on: `project(":x")`, `project(path = ":x")`, `projects.x`. */
export function parseGradleDependencies(source: string, known: readonly string[]): string[] {
  const code = stripComments(source)
  const deps = new Set<string>()
  const calls = [...code.matchAll(/\bproject\s*\(/g)].length
  const literal = [
    ...code.matchAll(/\bproject\s*\(\s*(?:path\s*[:=]\s*)?["']([^"']+)["']\s*\)/g),
  ].map((m) => normalize(m[1] as string))
  if (literal.length !== calls) {
    throw new Error('build script: cannot read a project(...) reference that is not a literal path')
  }
  for (const path of literal) deps.add(path)

  const byAccessor = new Map(known.map((path) => [accessorOf(path), path]))
  for (const m of code.matchAll(/\bprojects((?:\.[A-Za-z0-9_]+)+)/g)) {
    const segments = (m[1] as string).slice(1).split('.')
    // `projects.core.dependencyProject` style suffixes: take the longest prefix that is a module.
    let found: string | undefined
    for (let n = segments.length; n > 0 && !found; n--) {
      found = byAccessor.get(segments.slice(0, n).join('.'))
    }
    if (!found) throw new Error(`build script: unknown project accessor projects.${m[1]?.slice(1)}`)
    deps.add(found)
  }

  for (const path of deps) {
    if (!known.includes(path)) throw new Error(`build script: unknown project ${path}`)
  }
  return [...deps].sort()
}

/** Reads the graph of the Gradle build rooted at `root`. Throws when it cannot be read for certain. */
export async function readGradleModuleGraph(
  root: string,
  read: (path: string) => Promise<string> = (path) => readFile(join(root, path), 'utf8'),
): Promise<ModuleGraph> {
  const optional = async (path: string) => {
    try {
      return await read(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
  }
  const settings = (await optional('settings.gradle.kts')) ?? (await optional('settings.gradle'))
  if (settings === undefined) throw new Error(`no settings.gradle(.kts) in ${root}`)
  const { modules: paths, includedBuilds } = parseGradleSettings(settings)

  const modules: ProjectModule[] = []
  for (const path of paths) {
    const dir = path.slice(1).replaceAll(':', '/')
    const script =
      (await optional(`${dir}/build.gradle.kts`)) ?? (await optional(`${dir}/build.gradle`)) ?? ''
    const dependsOn = parseGradleDependencies(script, paths).filter((dep) => dep !== path)
    modules.push({ path, dir, dependsOn })
  }
  return { modules, buildFiles: [...BUILD_FILES, ...includedBuilds.map((dir) => `${dir}/**`)] }
}

export function createGradleModuleGraphReader(): ModuleGraphReader {
  return { kind: 'gradle', read: (root) => readGradleModuleGraph(root) }
}
