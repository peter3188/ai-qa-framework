import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, matchesGlob, resolve } from 'node:path'
import {
  testgenReportSchema,
  type LlmProvider,
  type ProcessRunner,
  type TestgenReport,
} from '@aqf/core'
import { discoverProjects } from '@aqf/impact'
import { lintRequirements, loadRequirementFiles } from '@aqf/requirements'
import { createProcessRunner } from '@aqf/runner'
import {
  createOllamaProvider,
  createOpenAICompatibleProvider,
  designTemplate,
  generateTests,
  testSkeleton,
} from '@aqf/testgen'
import { loadQaConfig } from '../config.ts'
import type { CommandResult } from './req-lint.ts'

export interface TestgenOptions {
  cwd: string
  dir: string
  requirement: string
  /** Overrides of qa.config.ts `testgen`. */
  model?: string
  baseUrl?: string
  provider?: string
  /** Write a design table and skeleton without a model. */
  template: boolean
  skipMutation: boolean
  out: string
  summary?: string
  llm?: LlmProvider
  /** Generate for something other than a requirement (an incident). `requirement` holds its id. */
  target?: GenerationTarget
  runner?: ProcessRunner
}

const io = (cwd: string) => ({
  read: (path: string) => readFile(join(cwd, path), 'utf8'),
  write: async (path: string, content: string) => {
    await mkdir(dirname(join(cwd, path)), { recursive: true })
    await writeFile(join(cwd, path), content)
  },
  remove: (path: string) => rm(join(cwd, path), { force: true }),
})

export interface GenerationTarget {
  title: string
  criteria: { id: string; text: string }[]
  text: string
  components: string[]
  subject: { kind: 'requirement' | 'incident'; expect: 'pass' | 'fail' }
}

/** `qa testgen --req REQ-001` — generate tests for one requirement with a local model. */
export async function testgen(options: TestgenOptions): Promise<CommandResult> {
  const { cwd } = options
  const config = await loadQaConfig(cwd)
  const files = io(cwd)

  let target = options.target
  if (!target) {
    const { requirements } = lintRequirements(await loadRequirementFiles(options.dir, cwd))
    const found = requirements.find((r) => r.id === options.requirement)
    if (!found) return { exitCode: 1, stdout: `unknown requirement ${options.requirement}\n` }
    target = {
      title: found.title,
      criteria: found.criteria,
      text: await files.read(found.filePath),
      components: found.components,
      subject: { kind: 'requirement', expect: 'pass' },
    }
  }
  const requirement = { id: options.requirement, ...target }
  const text = target.text

  // Sources: files matching the requirement's `components`; tests go to their workspace.
  const projects = await discoverProjects(cwd)
  const matched = projects.flatMap((p) =>
    p.files
      .filter((f) => requirement.components.some((g) => matchesGlob(f, g)))
      .map((f) => ({ project: p, path: f })),
  )
  if (matched.length === 0) {
    return { exitCode: 1, stdout: `${requirement.id} has no components matching a source file\n` }
  }
  const project = matched[0]?.project
  if (!project) return { exitCode: 1, stdout: 'no workspace found\n' }
  const sources = await Promise.all(
    matched
      .filter((m) => m.project === project)
      .map(async (m) => ({ path: m.path, content: await files.read(m.path) })),
  )
  const isNuxt = project.nuxt !== undefined

  if (options.template) {
    const folder = target.subject.kind === 'incident' ? 'regression' : 'generated'
    const testFile = `${project.dir}/test/${folder}/${requirement.id}.test.ts`
    await files.write(
      `test-design/${requirement.id}.md`,
      designTemplate(requirement.id, requirement.title, requirement.criteria),
    )
    await files.write(
      testFile,
      testSkeleton(requirement.id, requirement.title, requirement.criteria, target.subject.kind),
    )
    return {
      exitCode: 0,
      stdout: `template written: test-design/${requirement.id}.md, ${testFile} (no model used)\n`,
    }
  }

  // Style example: an existing unit test of the same workspace (prefer one that imports a source).
  const tests = project.files.filter(
    (f) => /\/test\/.*\.test\.ts$/.test(f) && !/\/(?:generated|regression)\//.test(f),
  )
  const names = sources.map(
    (s) =>
      s.path
        .split('/')
        .pop()
        ?.replace(/\.(?:ts|vue)$/, '') ?? '',
  )
  let example: { path: string; content: string } | undefined
  for (const path of tests) {
    const content = await files.read(path)
    if (!example || names.some((n) => n && content.includes(n))) example = { path, content }
    if (names.some((n) => n && content.includes(n))) break
  }

  const settings = config.testgen
  const provider = options.provider ?? settings.provider
  const providerOptions = {
    baseUrl: options.baseUrl ?? settings.baseUrl,
    model: options.model ?? settings.model,
    temperature: settings.temperature,
    timeoutMs: settings.timeoutMs,
    contextLength: settings.contextLength,
    ...(process.env[settings.apiKeyEnv]
      ? { apiKey: process.env[settings.apiKeyEnv] as string }
      : {}),
  }
  const llm =
    options.llm ??
    (provider === 'openai-compatible'
      ? createOpenAICompatibleProvider(providerOptions)
      : createOllamaProvider(providerOptions))

  const report = await generateTests({
    requirement: {
      id: requirement.id,
      title: requirement.title,
      criteria: requirement.criteria,
      text,
    },
    sources,
    ...(example ? { example } : {}),
    workspaceDir: project.dir,
    isNuxt,
    subject: target.subject,
    provider: llm,
    runner: options.runner ?? createProcessRunner(),
    io: files,
    repoRoot: resolve(cwd),
    maxAttempts: settings.maxAttempts,
    skipMutation: options.skipMutation,
    log: (line) => process.stderr.write(`[testgen] ${line}\n`),
  })

  const validated = testgenReportSchema.parse(report)
  await files.write(
    `${options.out}/${requirement.id}.json`,
    `${JSON.stringify(validated, null, 2)}\n`,
  )
  const markdown = renderTestgenMarkdown(validated)
  if (options.summary) await appendFile(options.summary, markdown)
  return { exitCode: validated.accepted ? 0 : 1, stdout: markdown }
}

/** The line of a tool's output that best explains a failure. */
export function keyLine(output: string | undefined): string {
  const lines = (output ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  const informative = /error|fail|expected|cannot|unterminated|unexpected|not found|×|✖|✗/i
  const useful = lines.filter((l) => !/^RUN\s/.test(l) && !/⎯{3,}/.test(l))
  return (
    useful.find((l) => /^\w*Error\b/.test(l)) ??
    useful.find((l) => informative.test(l)) ??
    useful[0] ??
    ''
  )
}

export function renderTestgenMarkdown(report: TestgenReport): string {
  const status = report.accepted ? '✅ 채택' : '❌ 채택 안 됨'
  const mutation = report.mutation
    ? `${report.mutation.score ?? '-'}% (${report.mutation.killed}/${report.mutation.total} 탐지)`
    : '-'
  const lines = [
    `## AI 테스트 생성 — ${report.requirement} ${status}`,
    '',
    `- 모델: \`${report.provider}\` · 시도 ${report.attempts.length}회 · ${Math.round(report.durationMs / 1000)}초`,
    `- 설계: \`${report.designFile}\` (${report.design?.cases.length ?? 0}개 케이스)` +
      (report.uncoveredCriteria.length > 0
        ? ` · 케이스 없는 AC: ${report.uncoveredCriteria.join(', ')}`
        : ''),
    `- 테스트: ${report.accepted ? `\`${report.testFile}\`` : '(검증 실패로 삭제됨)'}`,
    `- 생성 테스트만으로 측정한 mutation: ${mutation}`,
    '',
    '| 시도 | 단계 | 결과 |',
    '|---|---|---|',
    ...report.attempts.map(
      (a) =>
        `| ${a.attempt} | ${a.stage} | ${a.passed ? '✅' : `❌ ${keyLine(a.output)}`.slice(0, 160).replace(/\|/g, '\\|')} |`,
    ),
  ]
  if (report.droppedTests.length > 0) {
    lines.push(
      '',
      `### 검토 필요: 실패해서 제외한 테스트 ${report.droppedTests.length}개`,
      '',
      '테스트가 틀렸거나 **구현이 요구사항과 다를 수 있습니다**. 하나씩 확인하세요.',
      '',
      ...report.droppedTests.map((t) => `- ${t.title} — ${t.failure.slice(0, 200)}`),
    )
  }
  if (report.accepted) {
    lines.push('', '> 생성 테스트는 사람이 리뷰한 뒤 merge하세요 (CLAUDE.md: `ai-generated` 라벨).')
  }
  return `${lines.join('\n')}\n`
}
