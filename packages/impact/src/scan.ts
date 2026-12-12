/**
 * Lightweight, regex based source scanning. It does not need to be a full parser:
 * a missed edge is caught by the fail-safe rules and the shadow-mode miss check.
 */

const IMPORT_PATTERNS = [
  // import x from 'a' / import { x } from 'a' / import type { X } from 'a' / export { x } from 'a'
  /(?:^|[\s;])(?:import|export)\s+(?:type\s+)?[^'"`;]*?\sfrom\s*['"]([^'"]+)['"]/g,
  // import 'a'
  /(?:^|[\s;])import\s*['"]([^'"]+)['"]/g,
  // import('a'), vi.mock('a'), vi.importActual('a'), require('a')
  /(?:\bimport|\bvi\.(?:mock|doMock|importActual|importMock)|\brequire)\s*\(\s*['"]([^'"]+)['"]/g,
]

/**
 * Removes comments while respecting string and template literals, so that `'a/**'` or
 * `'https://x'` inside strings are not mistaken for comments. Regex literals are not
 * tracked; a `//` inside one only hides the rest of that line.
 */
export function stripComments(source: string): string {
  let out = ''
  let i = 0
  while (i < source.length) {
    const ch = source[i] as string
    const next = source[i + 1]
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++
    } else if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      i = end === -1 ? source.length : end + 2
      out += ' '
    } else if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1
      while (j < source.length && source[j] !== ch) j += source[j] === '\\' ? 2 : 1
      out += source.slice(i, j + 1)
      i = j + 1
    } else {
      out += ch
      i++
    }
  }
  return out
}

/** Module specifiers imported by a JS/TS source. */
export function extractImports(source: string): string[] {
  const code = stripComments(source)
  const specifiers = new Set<string>()
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of code.matchAll(pattern)) {
      if (match[1]) specifiers.add(match[1])
    }
  }
  return [...specifiers]
}

/** All identifiers that appear in code (used to detect Nuxt auto-imports). */
export function extractIdentifiers(source: string): Set<string> {
  const code = stripComments(source).replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, ' ')
  return new Set(code.match(/[A-Za-z_$][\w$]*/g) ?? [])
}

export interface VueParts {
  script: string
  template: string
}

/** Splits a Vue SFC into its script(s) and template. */
export function splitVue(source: string): VueParts {
  const scripts = [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '')
  const template = /<template\b[^>]*>([\s\S]*)<\/template>/.exec(source)?.[1] ?? ''
  return { script: scripts.join('\n'), template }
}

const pascal = (name: string) =>
  name
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')

/**
 * Component names used in a template, normalized to PascalCase.
 * `<cart-item-row>` and `<LazyCartItemRow>` both yield `CartItemRow` (and the raw name).
 */
export function extractComponentTags(template: string): Set<string> {
  const names = new Set<string>()
  for (const match of template.matchAll(/<([A-Z][\w]*|[a-z][a-z0-9]*(?:-[a-z0-9]+)+)(?=[\s/>])/g)) {
    const tag = match[1]
    if (!tag) continue
    const name = tag.includes('-') ? pascal(tag) : tag
    names.add(name)
    if (name.startsWith('Lazy') && name.length > 4) names.add(name.slice(4))
  }
  return names
}

/** Template expressions can also call auto-imported functions (`{{ formatKrw(total) }}`). */
export function extractTemplateIdentifiers(template: string): Set<string> {
  const expressions = [
    ...[...template.matchAll(/\{\{([\s\S]*?)\}\}/g)].map((m) => m[1] ?? ''),
    ...[...template.matchAll(/\s(?::|@|v-)[\w.:-]*\s*=\s*"([^"]*)"/g)].map(
      (m) => m[1] ?? '',
    ),
  ]
  return extractIdentifiers(expressions.join('\n'))
}
