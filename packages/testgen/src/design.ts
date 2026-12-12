import { z } from 'zod'
import { testDesignSchema, type TestDesign } from '@aqf/core'

/** JSON schema for structured output (Ollama `format`, OpenAI `response_format`). */
export const designJsonSchema = z.toJSONSchema(testDesignSchema) as Record<string, unknown>

/** The model's answer for the code step. `suspectedBug` is '' unless the implementation looks wrong. */
export const codeAnswerSchema = z.object({ code: z.string().min(1), suspectedBug: z.string() })
export const codeJsonSchema = z.toJSONSchema(codeAnswerSchema) as Record<string, unknown>

export interface Criterion {
  id: string
  text: string
}

/** Strips a ```json fence some models add even in structured-output mode. */
export function unfence(text: string): string {
  const match = /^\s*```[\w-]*\s*\n([\s\S]*?)\n?```\s*$/.exec(text)
  return match ? (match[1] ?? '') : text.trim()
}

/** Parses the design answer, drops cases for unknown criteria and reports criteria left uncovered. */
export function parseDesign(
  raw: string,
  criteria: readonly Criterion[],
): { design: TestDesign; uncovered: string[] } {
  const parsed = testDesignSchema.parse(JSON.parse(unfence(raw)))
  const known = new Set(criteria.map((c) => c.id))
  const cases = parsed.cases.filter((c) => known.has(c.criterion))
  if (cases.length === 0) throw new Error('the design has no case for any acceptance criterion')
  const covered = new Set(cases.map((c) => c.criterion))
  return {
    design: { cases },
    uncovered: criteria.map((c) => c.id).filter((id) => !covered.has(id)),
  }
}

const TECHNIQUE: Record<TestDesign['cases'][number]['technique'], string> = {
  'equivalence-partitioning': '동등 분할',
  'boundary-value': '경계값',
  'decision-table': '결정 테이블',
  'state-transition': '상태 전이',
  'error-guessing': '오류 추측',
}

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

/** Human-reviewable design table, committed next to the generated test. */
export function renderDesignMarkdown(input: {
  requirementId: string
  title: string
  criteria: readonly Criterion[]
  design: TestDesign
  uncovered: readonly string[]
  provider: string
  testFile: string
}): string {
  const lines = [
    `# 테스트 설계 — ${input.requirementId} ${input.title}`,
    '',
    `> AI 생성(${input.provider}) · 사람 리뷰 필요 · 테스트 코드: \`${input.testFile}\``,
    '',
    '## 수용 기준',
    '',
    ...input.criteria.map((c) => `- ${c.id}: ${c.text}`),
    '',
    '## 설계',
    '',
    '| # | AC | 기법 | 케이스 | 입력 | 기대 결과 |',
    '|---|---|---|---|---|---|',
    ...input.design.cases.map(
      (c, i) =>
        `| ${i + 1} | ${c.criterion} | ${TECHNIQUE[c.technique]} | ${cell(c.description)} | ${cell(c.input)} | ${cell(c.expected)} |`,
    ),
  ]
  if (input.uncovered.length > 0) {
    lines.push('', `⚠️ 설계에 케이스가 없는 수용 기준: ${input.uncovered.join(', ')}`)
  }
  return `${lines.join('\n')}\n`
}
