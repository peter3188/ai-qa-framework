import { basename } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'

export const REQUIREMENT_ID = /^REQ-\d{3,}$/
const CRITERION_LINE = /^\s*[-*]\s+(AC\d+)\s*[:：]\s*(.+?)\s*$/
const CRITERIA_HEADING = /^##\s+(수용\s*기준|Acceptance\s+Criteria)\s*$/i
const NEXT_SECTION = /^#{1,2}\s/

export const frontmatterSchema = z.object({
  id: z.string().regex(REQUIREMENT_ID, 'id must look like REQ-001'),
  title: z.string().trim().min(1, 'title is required'),
  priority: z.enum(['high', 'medium', 'low']),
  components: z.array(z.string().min(1)).default([]),
})

export interface AcceptanceCriterion {
  id: string
  text: string
}

export interface Requirement {
  id: string
  title: string
  priority: 'high' | 'medium' | 'low'
  components: string[]
  criteria: AcceptanceCriterion[]
  filePath: string
}

export interface Issue {
  file: string
  severity: 'error' | 'warning'
  message: string
}

export interface ParseResult {
  requirement?: Requirement
  issues: Issue[]
}

function splitFrontmatter(content: string): { data: string; body: string } | undefined {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return undefined
  const end = normalized.indexOf('\n---', 4)
  if (end === -1) return undefined
  const after = normalized.indexOf('\n', end + 4)
  return {
    data: normalized.slice(4, end),
    body: after === -1 ? '' : normalized.slice(after + 1),
  }
}

/** Reads acceptance criteria from the `## 수용 기준` / `## Acceptance Criteria` section. */
export function parseCriteria(body: string): { criteria: AcceptanceCriterion[]; found: boolean } {
  const criteria: AcceptanceCriterion[] = []
  let inSection = false
  let found = false
  for (const line of body.split('\n')) {
    if (CRITERIA_HEADING.test(line)) {
      inSection = true
      found = true
      continue
    }
    if (inSection && NEXT_SECTION.test(line)) inSection = false
    if (!inSection) continue
    const match = CRITERION_LINE.exec(line)
    if (match?.[1] && match[2]) criteria.push({ id: match[1], text: match[2] })
  }
  return { criteria, found }
}

/** Parses one requirement file. Never throws: problems are returned as issues. */
export function parseRequirement(content: string, filePath: string): ParseResult {
  const issues: Issue[] = []
  const error = (message: string) => issues.push({ file: filePath, severity: 'error', message })
  const warn = (message: string) => issues.push({ file: filePath, severity: 'warning', message })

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

  const front = frontmatterSchema.safeParse(data ?? {})
  if (!front.success) {
    for (const issue of front.error.issues) {
      error(`frontmatter.${issue.path.join('.') || '(root)'}: ${issue.message}`)
    }
    return { issues }
  }

  const expectedName = `${front.data.id}.md`
  if (basename(filePath) !== expectedName) {
    error(`file name must match the id (${expectedName})`)
  }

  const { criteria, found } = parseCriteria(parts.body)
  if (!found) error('missing "## 수용 기준" (or "## Acceptance Criteria") section')
  else if (criteria.length === 0) error('no acceptance criteria (expected lines like "- AC1: ...")')

  const seen = new Set<string>()
  let numberingWarned = false
  criteria.forEach((criterion, index) => {
    if (seen.has(criterion.id)) error(`duplicate acceptance criterion ${criterion.id}`)
    seen.add(criterion.id)
    if (!numberingWarned && criterion.id !== `AC${index + 1}`) {
      numberingWarned = true
      warn(
        `acceptance criteria should be numbered AC1, AC2, ... (found ${criterion.id} at #${index + 1})`,
      )
    }
  })

  return {
    requirement: { ...front.data, criteria, filePath },
    issues,
  }
}
