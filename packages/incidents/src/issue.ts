/**
 * GitHub Issue Form → incident document.
 * Issue forms render their body as `### <label>\n\n<value>` blocks; empty fields are `_No response_`.
 */

export interface IssueInput {
  number: number
  title: string
  body: string
  url: string
}

const FIELDS = {
  severity: ['심각도', 'Severity'],
  occurredAt: ['발생 시각', 'Occurred at'],
  requirements: ['관련 요구사항', 'Requirements'],
  components: ['관련 파일', 'Components'],
  symptom: ['증상', 'Symptom'],
  reproduce: ['재현 절차', 'Steps to reproduce'],
  expected: ['기대 동작', 'Expected behaviour'],
} as const

/** `### Label` blocks of an issue form body; `_No response_` becomes ''. */
export function readIssueForm(body: string): Record<string, string> {
  const fields: Record<string, string> = {}
  let current: string | undefined
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    const heading = /^###\s+(.+?)\s*$/.exec(line)
    if (heading?.[1]) {
      current = heading[1]
      fields[current] = ''
    } else if (current) {
      fields[current] += `${line}\n`
    }
  }
  for (const key of Object.keys(fields)) {
    const value = (fields[key] ?? '').trim()
    fields[key] = value === '_No response_' ? '' : value
  }
  return fields
}

function field(fields: Record<string, string>, names: readonly string[]): string {
  for (const name of names) {
    const key = Object.keys(fields).find((k) => k.toLowerCase().startsWith(name.toLowerCase()))
    if (key !== undefined) return fields[key] ?? ''
  }
  return ''
}

/** Next free `INC-<year>-NNN`. */
export function nextIncidentId(existing: readonly string[], year: number): string {
  const numbers = existing
    .map((id) => new RegExp(`^INC-${year}-(\\d{3})$`).exec(id)?.[1])
    .filter((n): n is string => n !== undefined)
    .map(Number)
  const next = (numbers.length === 0 ? 0 : Math.max(...numbers)) + 1
  return `INC-${year}-${String(next).padStart(3, '0')}`
}

const asList = (text: string) => {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  return lines.map((l) => (/^(?:[-*]|\d+[.)])\s+/.test(l) ? l : `- ${l}`)).join('\n')
}

const yamlString = (text: string) => JSON.stringify(text)

/** Builds the incident document for an issue. Unknown or empty fields get safe defaults. */
export function incidentFromIssue(
  issue: IssueInput,
  options: { existingIds: readonly string[]; now: Date },
): { id: string; markdown: string } {
  const fields = readIssueForm(issue.body)
  const severity = /sev[1-4]/i.exec(field(fields, FIELDS.severity))?.[0]?.toLowerCase() ?? 'sev3'
  const occurred =
    /\d{4}-\d{2}-\d{2}/.exec(field(fields, FIELDS.occurredAt))?.[0] ??
    options.now.toISOString().slice(0, 10)
  const id = nextIncidentId(options.existingIds, Number(occurred.slice(0, 4)))
  const requirements = [...new Set(field(fields, FIELDS.requirements).match(/REQ-\d{3,}/g) ?? [])]
  const components = field(fields, FIELDS.components)
    .split(/[\n,]/)
    .map((c) =>
      c
        .replace(/^[-*]\s+/, '')
        .replace(/`/g, '')
        .trim(),
    )
    .filter(Boolean)
  const title =
    issue.title.replace(/^\s*\[(?:장애|incident)\]\s*/i, '').trim() || `Issue #${issue.number}`
  const list = (name: string, values: string[]) =>
    values.length === 0 ? `${name}: []` : `${name}:\n${values.map((v) => `  - ${v}`).join('\n')}`

  const markdown = [
    '---',
    `id: ${id}`,
    `title: ${yamlString(title)}`,
    `severity: ${severity}`,
    'status: open',
    `occurredAt: ${occurred}`,
    list('requirements', requirements),
    list('components', components),
    `issue: ${issue.url}`,
    '---',
    '',
    `> GitHub Issue #${issue.number}에서 생성된 초안입니다. 분석하면서 채워 주세요.`,
    '',
    '## 증상',
    '',
    field(fields, FIELDS.symptom) || '(분석 후 작성)',
    '',
    '## 재현 절차',
    '',
    asList(field(fields, FIELDS.reproduce)) || '(분석 후 작성)',
    '',
    '## 기대 동작',
    '',
    asList(field(fields, FIELDS.expected)) || '- (분석 후 작성)',
    '',
    '## 근본 원인',
    '',
    '(분석 후 작성)',
    '',
    '## 재발 방지',
    '',
    '(분석 후 작성)',
    '',
  ].join('\n')
  return { id, markdown }
}
