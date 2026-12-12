import { readFile } from 'node:fs/promises'
import { join, normalize } from 'node:path'

/** `~/*` → `/abs/app/*` style alias, taken from Nuxt's generated tsconfig paths. */
export interface Alias {
  /** Alias key without a trailing `/*`, e.g. `~` or `#imports`. */
  key: string
  /** True for `key/*` patterns (prefix match), false for exact keys. */
  prefix: boolean
  /** Absolute target without a trailing `/*`. */
  target: string
}

export interface NuxtInfo {
  aliases: Alias[]
  /** Auto-imported symbol → absolute file (only project files, not Nuxt/Vue internals). */
  autoImports: Map<string, string>
  /** Global component name → absolute file. */
  components: Map<string, string>
}

const isLocal = (path: string) => !path.includes('node_modules')

/** Parses `.nuxt/imports.d.ts`: `export { a, b } from '../app/utils/cart';` */
export function parseImportsDts(source: string, nuxtDir: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const match of source.matchAll(/export\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    const [, names, from] = match
    if (!names || !from || !from.startsWith('.') || !isLocal(from)) continue
    const file = normalize(join(nuxtDir, from))
    for (const raw of names.split(',')) {
      // `default as foo` or `type Foo` → the local name is the last word.
      const name = raw.trim().split(/\s+/).pop()
      if (name) map.set(name, file)
    }
  }
  return map
}

/** Parses `.nuxt/components.d.ts`: `export const CartItemRow: typeof import("../app/components/X.vue")['default']` */
export function parseComponentsDts(source: string, nuxtDir: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const match of source.matchAll(
    /export\s+const\s+(\w+)\s*:[^\n]*?import\(\s*["']([^"']+)["']\s*\)/g,
  )) {
    const [, name, from] = match
    if (!name || !from || !from.startsWith('.') || !isLocal(from)) continue
    map.set(name, normalize(join(nuxtDir, from)))
  }
  return map
}

/** Reads `compilerOptions.paths` from `.nuxt/tsconfig.app.json` (paths are relative to `.nuxt`). */
export function parseTsconfigPaths(json: string, nuxtDir: string): Alias[] {
  const parsed = JSON.parse(json) as { compilerOptions?: { paths?: Record<string, string[]> } }
  const aliases: Alias[] = []
  for (const [key, targets] of Object.entries(parsed.compilerOptions?.paths ?? {})) {
    const target = targets[0]
    if (!target || !target.startsWith('.') || !isLocal(target)) continue
    const prefix = key.endsWith('/*')
    aliases.push({
      key: prefix ? key.slice(0, -2) : key,
      prefix,
      target: normalize(join(nuxtDir, prefix ? target.replace(/\/\*$/, '') : target)),
    })
  }
  // Longest keys first so `~~` wins over `~`.
  return aliases.sort((a, b) => b.key.length - a.key.length)
}

/** Loads Nuxt's generated type files. Returns undefined when `nuxt prepare` has not run. */
export async function loadNuxtInfo(
  projectRoot: string,
  nuxtDirName = '.nuxt',
): Promise<NuxtInfo | undefined> {
  const nuxtDir = join(projectRoot, nuxtDirName)
  try {
    const [imports, components, tsconfig] = await Promise.all([
      readFile(join(nuxtDir, 'imports.d.ts'), 'utf8'),
      readFile(join(nuxtDir, 'components.d.ts'), 'utf8'),
      readFile(join(nuxtDir, 'tsconfig.app.json'), 'utf8'),
    ])
    return {
      aliases: parseTsconfigPaths(tsconfig, nuxtDir),
      autoImports: parseImportsDts(imports, nuxtDir),
      components: parseComponentsDts(components, nuxtDir),
    }
  } catch {
    return undefined
  }
}
