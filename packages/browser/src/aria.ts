import { unquoteAriaLine, type Locator, type PageElement } from '@aqf/core'

/** Roles the explorer can act on. Everything else in the snapshot is context. */
export const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'spinbutton',
  'checkbox',
  'radio',
  'switch',
  'combobox',
  'listbox',
  'option',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'slider',
])

// `- role "name" [attr] [attr=value]: value` — the line shape of Playwright's aria snapshot.
// `- /url: /cart` — the target of the link above it.
const URL_LINE = /^\s*- \/url: (.*)$/
const LINE = /^\s*- ([a-z]+)(?: "((?:[^"\\]|\\.)*)")?((?: \[[^\]]*\])*)(?::\s*(.*))?$/

function unquote(text: string): string {
  const trimmed = text.trim()
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      return JSON.parse(trimmed) as string
    } catch {
      return trimmed.slice(1, -1)
    }
  }
  return trimmed
}

export interface ParsedElement extends PageElement {
  locator: Locator
}

/**
 * Interactive elements of an aria snapshot, in document order, each with a ref (`e1`, `e2` …)
 * and the role + accessible name locator used to act on it and to replay it later.
 * Unnamed elements are located by their position among all elements of the same role.
 */
export function parseAriaSnapshot(snapshot: string): ParsedElement[] {
  const elements: ParsedElement[] = []
  const seen = new Map<string, number>()
  for (const raw of snapshot.split('\n')) {
    const line = unquoteAriaLine(raw)
    const url = URL_LINE.exec(line)
    const last = elements.at(-1)
    if (url && last?.role === 'link' && last.url === undefined) {
      last.url = unquote(url[1] ?? '')
      continue
    }
    const match = LINE.exec(line)
    if (!match) continue
    const [, role = '', rawName, attrs = '', rawValue] = match
    if (!INTERACTIVE_ROLES.has(role)) continue
    const name = rawName === undefined ? '' : unquote(`"${rawName}"`)
    const key = name === '' ? `${role}\u0000*` : `${role}\u0000${name}`
    const nth = seen.get(key) ?? 0
    seen.set(key, nth + 1)
    const value = rawValue === undefined || rawValue.trim() === '' ? undefined : unquote(rawValue)
    elements.push({
      ref: `e${elements.length + 1}`,
      role,
      name,
      disabled: /\[disabled(?:=true)?\]/.test(attrs),
      ...(value !== undefined ? { value } : {}),
      locator: { role, name, nth },
    })
  }
  // An unnamed element's position counts every element of its role (getByRole(role).nth(i)).
  const byRole = new Map<string, number>()
  for (const element of elements) {
    const index = byRole.get(element.role) ?? 0
    byRole.set(element.role, index + 1)
    if (element.name === '') element.locator = { ...element.locator, nth: index }
  }
  return elements
}

/** Replaces every occurrence of the given secret values (longest first). */
export function redact(text: string, secrets: Iterable<string>): string {
  let out = text
  const values = [...secrets].filter((s) => s.length > 0).sort((a, b) => b.length - a.length)
  for (const value of values) out = out.split(value).join('••••')
  return out
}
