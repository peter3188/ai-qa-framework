import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ModuleGraph, ModuleGraphReader, ProjectModule } from '@aqf/core'
import { stripComments } from './scan.ts'

/**
 * Static SwiftPM module graph (docs/multiplatform.md §4.3): the targets of Package.swift and their
 * dependencies on each other. Swift is not run (impact runs on Linux without a toolchain). Anything
 * it cannot read for certain (computed names, non-literal dependencies, no targets) throws, and the
 * caller then runs the whole project (fail-safe, like the Gradle reader).
 */

/** Build configuration: a change here can affect every target. */
const BUILD_FILES = ['Package.swift', 'Package@swift-*.swift', 'Package.resolved']

/** Target kinds and the folder SwiftPM looks in when `path:` is not given. */
const KINDS: Record<string, string> = {
  target: 'Sources',
  executableTarget: 'Sources',
  testTarget: 'Tests',
  macro: 'Sources',
  plugin: 'Plugins',
  systemLibrary: 'Sources',
  binaryTarget: '',
}

/** Index just after the `)` / `]` that closes the bracket opened at `open`, skipping strings. */
function closing(code: string, open: number): number {
  let depth = 0
  for (let i = open; i < code.length; i++) {
    const c = code[i]
    if (c === '"') {
      i++
      while (i < code.length && code[i] !== '"') i += code[i] === '\\' ? 2 : 1
    } else if (c === '(' || c === '[') {
      depth++
    } else if (c === ')' || c === ']') {
      depth--
      if (depth === 0) return i + 1
    }
  }
  throw new Error('Package.swift: unbalanced brackets')
}

/** Top-level comma-separated items of a bracket's inside (`a, f(b, c), d` → 3 items). */
function items(inside: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < inside.length; i++) {
    const c = inside[i]
    if (c === '"') {
      i++
      while (i < inside.length && inside[i] !== '"') i += inside[i] === '\\' ? 2 : 1
    } else if (c === '(' || c === '[') {
      depth++
    } else if (c === ')' || c === ']') {
      depth--
    } else if (c === ',' && depth === 0) {
      out.push(inside.slice(start, i))
      start = i + 1
    }
  }
  out.push(inside.slice(start))
  return out.map((s) => s.trim()).filter((s) => s !== '')
}

/** `label: value` arguments of a call's inside. Unlabelled arguments get the label `''`. */
function args(inside: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const item of items(inside)) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([\s\S]*)$/.exec(item)
    map.set(m ? (m[1] as string) : '', m ? (m[2] as string).trim() : item)
  }
  return map
}

function literal(value: string | undefined, what: string): string {
  const m = value === undefined ? null : /^"((?:[^"\\]|\\.)*)"$/.exec(value)
  if (!m) throw new Error(`Package.swift: ${what} is not a string literal (${value ?? 'missing'})`)
  return m[1] as string
}

export interface SwiftTarget {
  name: string
  kind: string
  /** Folder relative to the package root. */
  dir: string
  /** Names from `dependencies:`; products of other packages (`.product`) are left out. */
  dependencies: string[]
}

/** Targets of a Package.swift manifest, read without running Swift. */
export function parseSwiftPackage(source: string): SwiftTarget[] {
  const code = stripComments(source)
  const targets: SwiftTarget[] = []
  const call = new RegExp(`\\.(${Object.keys(KINDS).join('|')})\\s*\\(`, 'g')
  // References such as `.target(name: "X")` inside a declaration's dependency list are skipped.
  let consumedUntil = 0
  for (const m of code.matchAll(call)) {
    if ((m.index as number) < consumedUntil) continue
    const open = (m.index as number) + m[0].length - 1
    const end = closing(code, open)
    consumedUntil = end
    const kind = m[1] as string
    const a = args(code.slice(open + 1, end - 1))
    // Products (`.plugin(name:targets:)`) share a name with target kinds; they are not modules.
    if (a.has('targets')) continue
    const name = literal(a.get('name'), `${kind} name`)
    const path = a.has('path') ? literal(a.get('path'), `${name} path`) : undefined
    const base = KINDS[kind] as string
    const dir = (path ?? (base === '' ? name : `${base}/${name}`))
      .replace(/^\.\//, '')
      .replace(/\/$/, '')
    const dependencies: string[] = []
    const deps = a.get('dependencies')
    if (deps !== undefined) {
      if (!deps.startsWith('[') || closing(deps, 0) !== deps.length) {
        throw new Error(`Package.swift: dependencies of ${name} are not a literal list`)
      }
      for (const item of items(deps.slice(1, -1))) {
        if (item.startsWith('"')) dependencies.push(literal(item, `dependency of ${name}`))
        else if (/^\.product\s*\(/.test(item)) continue
        else if (/^\.(target|byName)\s*\(/.test(item)) {
          const inner = item.slice(item.indexOf('(') + 1, -1)
          dependencies.push(literal(args(inner).get('name'), `dependency of ${name}`))
        } else {
          throw new Error(`Package.swift: cannot read dependency ${item} of ${name}`)
        }
      }
    }
    targets.push({ name, kind, dir, dependencies })
  }
  if (targets.length === 0) throw new Error('Package.swift: no literal targets found')
  const names = targets.map((t) => t.name)
  if (new Set(names).size !== names.length) throw new Error('Package.swift: duplicate target names')
  return targets
}

/** Reads the target graph of the Swift package rooted at `root`. */
export async function readSwiftPackageGraph(
  root: string,
  read: (path: string) => Promise<string> = (path) => readFile(join(root, path), 'utf8'),
): Promise<ModuleGraph> {
  const targets = parseSwiftPackage(await read('Package.swift'))
  const names = new Set(targets.map((t) => t.name))
  const modules: ProjectModule[] = targets.map((t) => ({
    path: t.name,
    dir: t.dir,
    // Plain strings may name a product of another package (`.byName`): only targets are modules.
    dependsOn: t.dependencies.filter((d) => names.has(d) && d !== t.name).sort(),
  }))
  return { modules, buildFiles: BUILD_FILES }
}

export function createSwiftPackageGraphReader(): ModuleGraphReader {
  return { kind: 'swiftpm', read: (root) => readSwiftPackageGraph(root) }
}
