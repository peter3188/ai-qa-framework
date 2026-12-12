import type { Criterion } from './design.ts'

/**
 * Offline mode (no model): a design table to fill in and a test skeleton with one `it.todo`
 * per acceptance criterion. Nothing is verified; the files are a starting point for a person.
 */
export function designTemplate(
  requirementId: string,
  title: string,
  criteria: readonly Criterion[],
): string {
  return [
    `# 테스트 설계 — ${requirementId} ${title}`,
    '',
    '> 템플릿(모델 없음) · 기법·입력·기대 결과를 채운 뒤 테스트를 작성하세요.',
    '',
    '| # | AC | 기법 | 케이스 | 입력 | 기대 결과 |',
    '|---|---|---|---|---|---|',
    ...criteria.map((c, i) => `| ${i + 1} | ${c.id} | | ${c.text.replace(/\|/g, '\\|')} | | |`),
    '',
    '기법: 동등 분할 · 경계값 · 결정 테이블 · 상태 전이 · 오류 추측',
    '',
  ].join('\n')
}

export function testSkeleton(
  requirementId: string,
  title: string,
  criteria: readonly Criterion[],
  kind: 'requirement' | 'incident' = 'requirement',
): string {
  const prefix = (c: Criterion) =>
    kind === 'incident' ? `@${requirementId}` : `[${requirementId}:${c.id}]`
  const escape = (text: string) => text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  return [
    "import { describe, it } from 'vitest'",
    '',
    `// TODO: implement from test-design/${requirementId}.md. it.todo is not allowed to be committed`,
    '// for long: the Quality Gate only accepts tests with real assertions.',
    `describe('${escape(`${requirementId} ${title}`)}', () => {`,
    ...criteria.map((c) => `  it.todo('${prefix(c)} ${escape(c.text)}')`),
    '})',
    '',
  ].join('\n')
}
