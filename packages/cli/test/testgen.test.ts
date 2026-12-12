import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { LlmProvider, LlmRequest, ProcessRunner } from '@aqf/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { run } from '../src/index.ts'
import { testgen } from '../src/commands/testgen.ts'

const FILES: Record<string, string> = {
  'package.json': JSON.stringify({ workspaces: ['packages/*'] }),
  'packages/lib/package.json': JSON.stringify({ name: '@x/lib' }),
  'packages/lib/src/math.ts': 'export const add = (a: number, b: number) => a + b\n',
  'packages/lib/src/other.ts': 'export const other = 1\n',
  'packages/lib/test/other.test.ts': "import { other } from '../src/other.ts'\n",
  'packages/lib/test/math.test.ts': "import { add } from '../src/math.ts'\nit('adds', () => {})\n",
  'requirements/REQ-001.md':
    '---\nid: REQ-001\ntitle: Add\npriority: high\ncomponents:\n  - packages/lib/src/math.ts\n---\n\n## 수용 기준\n\n- AC1: adds two numbers\n',
  'requirements/REQ-002.md':
    '---\nid: REQ-002\ntitle: Nothing\npriority: low\ncomponents:\n  - nowhere/**\n---\n\n## 수용 기준\n\n- AC1: x\n',
}

const DESIGN = JSON.stringify({
  cases: [
    {
      criterion: 'AC1',
      technique: 'equivalence-partitioning',
      description: 'adds',
      input: '1, 2',
      expected: '3',
    },
  ],
})
const CODE = [
  '```ts',
  "import { expect, it } from 'vitest'",
  "import { add } from '../../src/math'",
  "it('[REQ-001:AC1] adds', () => expect(add(1, 2)).toBe(3))",
  '```',
].join('\n')

let cwd: string
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'aqf-testgen-'))
  for (const [path, content] of Object.entries(FILES)) {
    await mkdir(dirname(join(cwd, path)), { recursive: true })
    await writeFile(join(cwd, path), content)
  }
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(cwd, { recursive: true, force: true })
})

function fakes() {
  const prompts: LlmRequest[] = []
  const answers = [DESIGN, CODE]
  const llm: LlmProvider = {
    name: 'fake:m',
    complete: async (request) => {
      prompts.push(request)
      return answers.shift() ?? ''
    },
  }
  const runner: ProcessRunner = {
    run: async () => 0,
    capture: async (_command, args) => {
      if (args[0] === 'stryker') {
        await mkdir(join(cwd, 'packages/lib/reports/testgen'), { recursive: true })
        await writeFile(
          join(cwd, 'packages/lib/reports/testgen/mutation.json'),
          JSON.stringify({ files: { 'src/math.ts': { mutants: [{ status: 'Killed' }] } } }),
        )
      }
      return { code: 0, output: '' }
    },
  }
  return { llm, runner, prompts }
}

const base = { dir: 'requirements', template: false, skipMutation: false, out: 'reports/testgen' }

describe('qa testgen', () => {
  it('generates, verifies and reports a test for a requirement', async () => {
    const { llm, runner, prompts } = fakes()
    const summary = join(cwd, 'summary.md')
    const result = await testgen({ cwd, ...base, requirement: 'REQ-001', llm, runner, summary })

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('## AI 테스트 생성 — REQ-001 ✅ 채택')
    expect(result.stdout).toContain('생성 테스트만으로 측정한 mutation: 100% (1/1 탐지)')
    expect(
      await readFile(join(cwd, 'packages/lib/test/generated/REQ-001.test.ts'), 'utf8'),
    ).toContain('[REQ-001:AC1] adds')
    expect(await readFile(join(cwd, 'test-design/REQ-001.md'), 'utf8')).toContain('| 1 | AC1 |')
    const report = JSON.parse(await readFile(join(cwd, 'reports/testgen/REQ-001.json'), 'utf8'))
    expect(report).toMatchObject({ accepted: true, provider: 'fake:m' })
    expect(await readFile(summary, 'utf8')).toBe(result.stdout)
    // Only the requirement's component is sent, plus the existing test that imports it as an example.
    expect(prompts[0]?.prompt).toContain('packages/lib/src/math.ts')
    expect(prompts[0]?.prompt).not.toContain('packages/lib/src/other.ts')
    expect(prompts[1]?.prompt).toContain('### packages/lib/test/math.test.ts')
  })

  it('writes a design table and skeleton without a model in template mode', async () => {
    const result = await testgen({ cwd, ...base, template: true, requirement: 'REQ-001' })

    expect(result).toEqual({
      exitCode: 0,
      stdout:
        'template written: test-design/REQ-001.md, packages/lib/test/generated/REQ-001.test.ts (no model used)\n',
    })
    expect(
      await readFile(join(cwd, 'packages/lib/test/generated/REQ-001.test.ts'), 'utf8'),
    ).toContain("it.todo('[REQ-001:AC1] adds two numbers')")
  })

  it('fails for unknown requirements and requirements without matching sources', async () => {
    expect((await testgen({ cwd, ...base, requirement: 'REQ-404' })).stdout).toBe(
      'unknown requirement REQ-404\n',
    )
    expect((await testgen({ cwd, ...base, requirement: 'REQ-002' })).stdout).toBe(
      'REQ-002 has no components matching a source file\n',
    )
  })

  it('validates arguments', async () => {
    expect((await run(['testgen'], cwd)).stdout).toContain('testgen needs --req <REQ-001>')
    expect(
      (await run(['testgen', '--req', 'REQ-001', '--provider', 'cloud'], cwd)).stdout,
    ).toContain('--provider must be ollama or openai-compatible (got cloud)')
  })

  it('tells the user when the local model is not running', async () => {
    const result = await run(
      ['testgen', '--req', 'REQ-001', '--base-url', 'http://127.0.0.1:9'],
      cwd,
    )
    expect(result.exitCode).toBe(1)
    const report = JSON.parse(await readFile(join(cwd, 'reports/testgen/REQ-001.json'), 'utf8'))
    expect(report.attempts[0].output).toContain(
      'cannot reach the local model at http://127.0.0.1:9/api/chat',
    )
  })
})

describe('keyLine', () => {
  it('prefers the error line over FAIL / RUN / separator lines', async () => {
    const { keyLine } = await import('../src/commands/testgen.ts')
    expect(
      keyLine(
        ' RUN  v4.1.12 /x\n\n ✓ a\n FAIL  test/a.test.ts > b\nAssertionError: expected 1 to be 2',
      ),
    ).toBe('AssertionError: expected 1 to be 2')
    expect(
      keyLine(
        ' RUN  v4\n⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯\n FAIL  a.test.ts\nError: Failed to resolve import "~/x"',
      ),
    ).toBe('Error: Failed to resolve import "~/x"')
    expect(keyLine('just text')).toBe('just text')
    expect(keyLine(undefined)).toBe('')
  })
})
