import { basename } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'

export const INCIDENT_ID = /^INC-\d{4}-\d{3}$/

const dateString = z
  .union([z.string(), z.date()])
  .transform((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v))
  .pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'use YYYY-MM-DD'))

export const incidentFrontmatterSchema = z.object({
  id: z.string().regex(INCIDENT_ID, 'id must look like INC-2026-001'),
  title: z.string().trim().min(1, 'title is required'),
  severity: z.enum(['sev1', 'sev2', 'sev3', 'sev4']),
  status: z.enum(['open', 'mitigated', 'resolved']),
  occurredAt: dateString,
  requirements: z.array(z.string().regex(/^REQ-\d{3,}$/)).default([]),
  components: z.array(z.string().min(1)).default([]),
  issue: z.string().url().optional(),
})

export type IncidentFrontmatter = z.output<typeof incidentFrontmatterSchema>

export interface Incident extends IncidentFrontmatter {
  /** `## 기대 동작` bullets: what correct behaviour looks like (become test criteria). */
  expected: string[]
  sections: Record<string, string>
  filePath: string
}

export interface Issue {
  file: string
  severity: 'error' | 'warning'
  message: string
}

/** Section headings (Korean, with English aliases). */
export const SECTIONS = {
  symptom: ['증상', 'Symptom'],
  reproduce: ['재현 절차', 'Steps to reproduce'],
  expected: ['기대 동작', 'Expected behaviour', 'Expected behavior'],
  cause: ['근본 원인', 'Root cause'],
  prevention: ['재발 방지', 'Prevention'],
} as const

const PLACEHOLDER = /^\s*(?:\(분석 후 작성\)|TODO|TBD|-)?\s*$/i

function splitFrontmatter(content: string): { data: string; body: string } | undefined {
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!text.startsWith('---\n')) return undefined
  const end = text.indexOf('\n---', 4)
  if (end === -1) return undefined
  const after = text.indexOf('\n', end + 4)
  return { data: text.slice(4, end), body: after === -1 ? '' : text.slice(after + 1) }
}

/** `## Heading` → section text. */
export function readSections(body: string): Record<string, string> {
  const sections: Record<string, string> = {}
  let current: string | undefined
  for (const line of body.split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading?.[1]) {
      current = heading[1]
      sections[current] = ''
    } else if (current) {
      sections[current] += `${line}\n`
    }
  }
  for (const key of Object.keys(sections)) sections[key] = (sections[key] ?? '').trim()
  return sections
}

export function section(
  sections: Record<string, string>,
  names: readonly string[],
): string | undefined {
  for (const name of names) {
    const found = Object.keys(sections).find((k) => k.toLowerCase() === name.toLowerCase())
    if (found !== undefined) return sections[found]
  }
  return undefined
}

/** Bullet or numbered list items of a section. */
export function listItems(text: string | undefined): string[] {
  return (text ?? '')
    .split('\n')
    .map((l) => /^\s*(?:[-*]|\d+[.)])\s+(.+?)\s*$/.exec(l)?.[1])
    .filter((item): item is string => Boolean(item))
}

/** Parses one incident document; problems are returned, never thrown. */
export function parseIncident(
  content: string,
  filePath: string,
): { incident?: Incident; issues: Issue[] } {
  const issues: Issue[] = []
  const error = (message: string) => issues.push({ file: filePath, severity: 'error', message })

  const parts = splitFrontmatter(content)
  if (!parts) {
    error('missing YAML frontmatter (--- ... ---) at the top of the file')
    return { issues }
  }
  let data: unknown
  try {
    data = parseYaml(parts.data)
  } catch (cause) {
    error(`invalid YAML frontmatter: ${(cause as Error).message}`)
    return { issues }
  }
  const front = incidentFrontmatterSchema.safeParse(data ?? {})
  if (!front.success) {
    for (const issue of front.error.issues)
      error(`frontmatter.${issue.path.join('.') || '(root)'}: ${issue.message}`)
    return { issues }
  }
  if (basename(filePath) !== `${front.data.id}.md`)
    error(`file name must match the id (${front.data.id}.md)`)

  const sections = readSections(parts.body)
  const required: (keyof typeof SECTIONS)[] = ['symptom', 'reproduce', 'expected']
  if (front.data.status === 'resolved') required.push('cause', 'prevention')
  for (const key of required) {
    const text = section(sections, SECTIONS[key])
    if (text === undefined) error(`missing "## ${SECTIONS[key][0]}" section`)
    else if (PLACEHOLDER.test(text))
      error(
        `"## ${SECTIONS[key][0]}" is empty${front.data.status === 'resolved' ? ' (required once resolved)' : ''}`,
      )
  }
  // Placeholder bullets (`- (분석 후 작성)`) are not behaviour to test.
  const expected = listItems(section(sections, SECTIONS.expected)).filter(
    (item) => !PLACEHOLDER.test(item),
  )
  if (section(sections, SECTIONS.expected) !== undefined && expected.length === 0) {
    error('"## 기대 동작" needs at least one list item (- ...)')
  }

  return { incident: { ...front.data, expected, sections, filePath }, issues }
}
